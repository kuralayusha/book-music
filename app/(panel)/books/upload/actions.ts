"use server";

import { requireUser } from "@/lib/supabase/server";
import { BOOKS_BUCKET, MAX_UPLOAD_BYTES } from "@/lib/constants";
import { estimateOcrCost, estimateTextCost, OCR_CHARS_PER_PAGE, type TextEstimate } from "@/lib/estimate-text";
import { MAX_PDF_PAGES } from "@/lib/ingest/parse-pdf";
import { AMBIENCE_LOOP_SECONDS, audioModels } from "@/lib/audio";
import { audioCost } from "@/lib/audio/prices";
import { DIRECTOR_ESTIMATE_USD } from "@/lib/audio/estimate";
type CreateBookInput = {
  title: string;
  author: string;
  fileName: string;
  size: number;
  contentHash: string;
  force?: boolean;
};

export type CreateBookResult =
  | { ok: true; bookId: string; path: string; token: string; contentType: string }
  | { ok: false; error: string }
  | { ok: false; duplicateOf: { id: string; title: string } };

export async function createBookUpload(input: CreateBookInput): Promise<CreateBookResult> {
  const { supabase, user } = await requireUser();

  const title = input.title.trim();
  if (!title) return { ok: false, error: "Başlık gerekli." };
  const ext = input.fileName.toLowerCase().split(".").pop();
  if (!ext || !UPLOAD_TYPES[ext]) {
    return { ok: false, error: "Yalnızca .txt, .rtf, .pdf ve .docx dosyaları destekleniyor." };
  }
  if (input.size <= 0 || input.size > MAX_UPLOAD_BYTES) {
    return { ok: false, error: "Dosya boş veya 50 MB'tan büyük." };
  }

  if (!input.force) {
    const { data: existing } = await supabase
      .from("book_music_books")
      .select("id, title")
      .eq("user_id", user.id)
      .eq("content_hash", input.contentHash)
      .limit(1)
      .maybeSingle();
    if (existing) return { ok: false, duplicateOf: existing };
  }

  const bookId = crypto.randomUUID();
  const path = `${user.id}/${bookId}/source.${ext}`;

  const { error: insertError } = await supabase.from("book_music_books").insert({
    id: bookId,
    user_id: user.id,
    title,
    author: input.author.trim() || null,
    source_path: path,
    source_type: ext,
    content_hash: input.contentHash,
  });
  if (insertError) return { ok: false, error: insertError.message };

  const { data, error } = await supabase.storage
    .from(BOOKS_BUCKET)
    .createSignedUploadUrl(path);
  if (error || !data) {
    await supabase.from("book_music_books").delete().eq("id", bookId);
    return { ok: false, error: error?.message ?? "Yükleme adresi oluşturulamadı." };
  }

  return {
    ok: true,
    bookId,
    path: data.path,
    token: data.token,
    contentType: UPLOAD_TYPES[ext],
  };
}

const UPLOAD_TYPES: Record<string, string> = {
  txt: "text/plain",
  rtf: "application/rtf",
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

/** New shared catalog/weather beds a book typically needs when the library is empty. */
const NEW_BEDS = { low: 2, high: 8 };

type Range = { low: number; high: number };
export type UploadEstimate = TextEstimate & { audioUsd: Range; ocr: { pages: number; usd: Range } | null };

/** `ocrPages` is set for scanned PDFs: the text length is then only a guess from the page count. */
export async function estimateUpload(chars: number, ocrPages?: number): Promise<UploadEstimate> {
  await requireUser();
  const pages = ocrPages ? Math.min(Math.max(1, Math.round(ocrPages)), MAX_PDF_PAGES) : 0;
  const text = await estimateTextCost(Math.max(0, Math.min(pages ? pages * OCR_CHARS_PER_PAGE : chars, 50_000_000)));
  const ocr = pages ? { pages, usd: await estimateOcrCost(pages) } : null;
  if (ocr) text.totalUsd = { low: text.totalUsd.low + ocr.usd.low, high: text.totalUsd.high + ocr.usd.high };
  const theme = audioCost(audioModels.music.fal) ?? 0;
  const bed = audioCost(audioModels.sfx.fal, AMBIENCE_LOOP_SECONDS) ?? 0;
  const base = DIRECTOR_ESTIMATE_USD + theme;
  return {
    ...text,
    ocr,
    audioUsd: { low: base + NEW_BEDS.low * bed, high: base + NEW_BEDS.high * bed },
  };
}
