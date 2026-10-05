"use server";

import { requireUser } from "@/lib/supabase/server";
import { createBookUploadForUser, type CreateBookInput, type CreateBookResult } from "@/lib/books/create-upload";
import { estimateOcrCost, estimateTextCost, OCR_CHARS_PER_PAGE, type TextEstimate } from "@/lib/estimate-text";
import { MAX_PDF_PAGES } from "@/lib/ingest/parse-pdf";
import { AMBIENCE_LOOP_SECONDS, audioModels } from "@/lib/audio";
import { audioCost } from "@/lib/audio/prices";
import { DIRECTOR_ESTIMATE_USD } from "@/lib/audio/estimate";

export type { CreateBookInput, CreateBookResult };

export async function createBookUpload(input: CreateBookInput): Promise<CreateBookResult> {
  const { supabase, user } = await requireUser();
  return createBookUploadForUser(supabase as never, user, input);
}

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
  const theme = audioCost(audioModels.music, 45) ?? 0;
  const bed = audioCost(audioModels.sfx, AMBIENCE_LOOP_SECONDS) ?? 0;
  const emotions = 5 * theme;
  const loop = audioCost(audioModels.music, 25) ?? 0;
  const base = DIRECTOR_ESTIMATE_USD + theme + loop + emotions;
  return {
    ...text,
    ocr,
    audioUsd: { low: base + NEW_BEDS.low * bed, high: base + NEW_BEDS.high * bed },
  };
}
