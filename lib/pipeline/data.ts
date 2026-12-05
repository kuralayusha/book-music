import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { BOOKS_BUCKET } from "@/lib/constants";
import { decodeTxt, normalizeText, type DecodedText } from "@/lib/ingest/parse-txt";
import { isRtf, rtfToText } from "@/lib/ingest/parse-rtf";
import { isPdf, pdfToText } from "@/lib/ingest/parse-pdf";
import { docxToText, isDocx } from "@/lib/ingest/parse-docx";
import { ocrPdf } from "@/lib/ingest/ocr-pdf";
import { logEvent, type PipelineContext } from "./context";
import type { BookProfile, MusicIdentity } from "@/lib/ai/schemas";

export type BookRow = {
  id: string;
  user_id: string;
  title: string;
  author: string | null;
  source_path: string;
  source_type: string;
  profile: BookProfile | null;
  language: string | null;
  music_identity: MusicIdentity | null;
};

export type ParagraphRow = {
  idx: number;
  text: string;
  separator: string;
  chapter_idx: number | null;
  is_heading: boolean;
};

export type SceneRow = {
  id: string;
  idx: number;
  start_paragraph: number;
  end_paragraph: number;
  /** SceneInfo (version 2) for current books; older books hold the legacy analysis shape. */
  analysis: unknown;
  summary: string | null;
};

const PAGE = 1000;

export async function getBook(bookId: string) {
  const { data, error } = await createAdminClient()
    .from("book_music_books")
    .select("id, user_id, title, author, source_path, source_type, profile, language, music_identity")
    .eq("id", bookId)
    .single();
  if (error) throw new Error(`book not found: ${error.message}`);
  const book = data as BookRow;
  // Storage is read with the secret key: never follow a path outside the owner's folder.
  if (book.source_path !== `${book.user_id}/${book.id}/source.${book.source_type}`) {
    throw new Error("invalid source path");
  }
  return book;
}

export async function updateBook(bookId: string, patch: Record<string, unknown>) {
  const { error } = await createAdminClient()
    .from("book_music_books")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", bookId);
  if (error) throw new Error(`book update failed: ${error.message}`);
}

export type SourceText = DecodedText & { bytes: number; normalized: string; headings: string[] };

const bookDir = (book: BookRow) => book.source_path.replace(/\/[^/]+$/, "");
const extractedPath = (book: BookRow) => `${bookDir(book)}/extracted.json`;

async function downloadText(path: string) {
  const { data, error } = await createAdminClient().storage.from(BOOKS_BUCKET).download(path);
  return error || !data ? null : data.text();
}

async function uploadText(path: string, text: string) {
  const { error } = await createAdminClient()
    .storage.from(BOOKS_BUCKET)
    .upload(path, new Blob([text], { type: "text/plain" }), { contentType: "text/plain", upsert: true });
  if (error) throw new Error(`upload failed (${path}): ${error.message}`);
}

/**
 * Results of finished units of work (windows) within one run, so a step cut
 * off by its time slice resumes instead of redoing — and re-paying — them.
 */
export function stepCheckpoint<T>(ctx: PipelineContext, book: BookRow, step: string) {
  const dir = `${bookDir(book)}/runs/${ctx.runId ?? "none"}/${step}`;
  return {
    get: async (key: string | number) => {
      const text = await downloadText(`${dir}/${key}.json`);
      return text ? (JSON.parse(text) as T) : null;
    },
    set: (key: string | number, value: T) => uploadText(`${dir}/${key}.json`, JSON.stringify(value)),
  };
}

type ExtractOptions = {
  ctx: PipelineContext;
  deadline: number;
  progress: (value: number, detail?: string) => Promise<void>;
};

/**
 * Decodes the uploaded file into text (OCR for scanned PDFs) and caches the
 * result next to the source, so later steps don't decode or OCR again.
 */
export async function extractSourceText(book: BookRow, opts: ExtractOptions): Promise<SourceText> {
  const { data, error } = await createAdminClient().storage.from(BOOKS_BUCKET).download(book.source_path);
  if (error || !data) throw new Error(`source download failed: ${error?.message}`);
  const bytes = await data.arrayBuffer();
  let decoded: DecodedText;
  let headings: string[] = [];
  if (book.source_type === "rtf") {
    if (!isRtf(bytes)) throw new Error("Dosya geçerli bir RTF değil ({\\rtf başlığı yok).");
    const rtf = rtfToText(bytes);
    decoded = { text: rtf.text, encoding: `rtf (windows-${rtf.codepage})` };
  } else if (book.source_type === "docx") {
    if (!isDocx(bytes)) throw new Error("Dosya geçerli bir DOCX değil.");
    const docx = await docxToText(bytes);
    decoded = { text: docx.text, encoding: "docx" };
    headings = docx.headings;
  } else if (book.source_type === "pdf") {
    if (!isPdf(bytes)) throw new Error("Dosya geçerli bir PDF değil (%PDF başlığı yok).");
    const pdf = await pdfToText(bytes);
    if (pdf.needsOcr) {
      await logEvent(opts.ctx, "parse", "info", "PDF'te metin katmanı yok, OCR yapılıyor", { pages: pdf.pages });
      const cacheDir = `${bookDir(book)}/ocr`;
      const ocr = await ocrPdf(opts.ctx, bytes, {
        get: (i) => downloadText(`${cacheDir}/${i}.txt`),
        set: (i, text) => uploadText(`${cacheDir}/${i}.txt`, text),
      }, {
        deadline: opts.deadline,
        progress: (done, total) => opts.progress(done / total, `OCR ${done}/${total} parça`),
      });
      decoded = { text: ocr.text, encoding: `pdf-ocr (${ocr.pages} sayfa)` };
    } else {
      decoded = { text: pdf.text, encoding: `pdf (${pdf.pages} sayfa)` };
    }
  } else {
    decoded = decodeTxt(bytes);
  }
  const source: SourceText = { ...decoded, bytes: bytes.byteLength, normalized: normalizeText(decoded.text), headings };
  await uploadText(extractedPath(book), JSON.stringify({ normalized: source.normalized, encoding: source.encoding, headings, bytes: source.bytes }));
  return source;
}

/** Text produced by the parse step; books parsed before the cache existed are decoded again. */
export async function loadSourceText(book: BookRow, ctx?: PipelineContext): Promise<SourceText> {
  const cached = await downloadText(extractedPath(book));
  if (cached) {
    const c = JSON.parse(cached) as { normalized: string; encoding: string; headings: string[]; bytes: number };
    return { text: c.normalized, normalized: c.normalized, encoding: c.encoding, headings: c.headings ?? [], bytes: c.bytes };
  }
  if (!ctx) throw new Error("Çıkarılmış metin yok; önce 'parse' adımı çalışmalı.");
  return extractSourceText(book, { ctx, deadline: Number.MAX_SAFE_INTEGER, progress: async () => {} });
}

export async function fetchParagraphs(bookId: string): Promise<ParagraphRow[]> {
  const admin = createAdminClient();
  const rows: ParagraphRow[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await admin
      .from("book_music_paragraphs")
      .select("idx, text, separator, chapter_idx, is_heading")
      .eq("book_id", bookId)
      .order("idx")
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`paragraph fetch failed: ${error.message}`);
    rows.push(...(data as ParagraphRow[]));
    if (!data || data.length < PAGE) break;
  }
  return rows;
}

export async function fetchScenes(bookId: string): Promise<SceneRow[]> {
  const { data, error } = await createAdminClient()
    .from("book_music_scenes")
    .select("id, idx, start_paragraph, end_paragraph, analysis, summary")
    .eq("book_id", bookId)
    .order("idx");
  if (error) throw new Error(`scene fetch failed: ${error.message}`);
  return data as SceneRow[];
}

export function formatParagraphs(paragraphs: ParagraphRow[]) {
  return paragraphs
    .map((p) => `[${p.idx}]${p.is_heading ? " (HEADING)" : ""} ${p.text}`)
    .join("\n\n");
}

export const estimateTokens = (chars: number) => Math.ceil(chars / 3.5);
