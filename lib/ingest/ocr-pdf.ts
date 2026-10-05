import "server-only";
import { PDFDocument } from "pdf-lib";
import { models, thinking } from "@/lib/ai/models";
import { OCR_SYSTEM } from "@/lib/ai/prompts";
import { trackedGenerateFromFile } from "@/lib/ai/tracked";
import type { PipelineContext } from "@/lib/pipeline/context";
import { checkDeadline } from "@/lib/pipeline/types";
import { mapWithConcurrency } from "@/lib/utils/limit";

/** Small page ranges: Gemini bills every page of an attached PDF, so the book is split instead of re-sent. */
export const OCR_PAGES_PER_CHUNK = 20;
const CONCURRENCY = 4;

export type OcrCache = {
  get(chunk: number): Promise<string | null>;
  set(chunk: number, text: string): Promise<void>;
};

async function splitPdf(bytes: ArrayBuffer) {
  const source = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const total = source.getPageCount();
  const chunks: Array<{ from: number; to: number; load: () => Promise<Uint8Array> }> = [];
  for (let from = 0; from < total; from += OCR_PAGES_PER_CHUNK) {
    const to = Math.min(total, from + OCR_PAGES_PER_CHUNK);
    chunks.push({
      from,
      to,
      load: async () => {
        const doc = await PDFDocument.create();
        const pages = await doc.copyPages(source, Array.from({ length: to - from }, (_, i) => from + i));
        pages.forEach((p) => doc.addPage(p));
        return doc.save();
      },
    });
  }
  return chunks;
}

const normalizeChunk = (text: string) =>
  text
    .replace(/\r\n?/g, "\n")
    .replace(/^```[a-z]*\n?|\n?```$/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/** A paragraph cut by a chunk boundary: no sentence end before, a lowercase start after. */
function joinChunks(chunks: string[]) {
  let text = "";
  for (const chunk of chunks.filter(Boolean)) {
    if (!text) text = chunk;
    else if (!/[.!?…:;"”»’)\]]$/u.test(text) && /^\p{Ll}/u.test(chunk)) text += ` ${chunk}`;
    else text += `\n\n${chunk}`;
  }
  return text;
}

/**
 * Transcribes a scanned PDF page range by page range. Finished chunks are
 * cached, so a run cut by the time budget resumes without paying again.
 */
export async function ocrPdf(
  ctx: PipelineContext,
  bytes: ArrayBuffer,
  cache: OcrCache,
  opts: { deadline: number; progress: (done: number, total: number) => Promise<void> },
) {
  const chunks = await splitPdf(bytes);
  const texts: string[] = new Array(chunks.length);
  let done = 0;
  await mapWithConcurrency(chunks, CONCURRENCY, async (chunk, i) => {
    const cached = await cache.get(i);
    if (cached !== null) {
      texts[i] = cached;
    } else {
      checkDeadline(opts.deadline);
      const { text, finishReason } = await trackedGenerateFromFile({
        ctx,
        step: "parse",
        model: models.ocr,
        system: OCR_SYSTEM,
        prompt: `Transcribe all ${chunk.to - chunk.from} pages of this PDF (book pages ${chunk.from + 1}–${chunk.to}).`,
        file: { data: await chunk.load(), mediaType: "application/pdf" },
        thinking: thinking.ocr,
        meta: { kind: "ocr", pages: `${chunk.from + 1}-${chunk.to}` },
      });
      if (finishReason === "length") throw new Error(`OCR çıktısı kesildi (sayfa ${chunk.from + 1}–${chunk.to}).`);
      texts[i] = normalizeChunk(text);
      await cache.set(i, texts[i]);
    }
    await opts.progress(++done, chunks.length);
  });
  return { text: joinChunks(texts), pages: chunks.at(-1)?.to ?? 0, chunks: chunks.length };
}
