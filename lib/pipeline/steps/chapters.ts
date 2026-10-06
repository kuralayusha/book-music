import { createAdminClient } from "@/lib/supabase/admin";
import { models, thinking } from "@/lib/ai/models";
import { CHAPTERS_SYSTEM } from "@/lib/ai/prompts";
import { ChapterWindow } from "@/lib/ai/schemas";
import { trackedGenerateObject } from "@/lib/ai/tracked";
import { normalizeChapterStarts, tagChapterChunks } from "@/lib/ingest/chapters";
import { logEvent } from "../context";
import { fetchParagraphs, getBook, stepCheckpoint, type ParagraphRow } from "../data";
import { checkDeadline, type StepFn } from "../types";

const PREVIEW_CHARS = 140;
const WINDOW_CHARS = 120_000;

function catalogLine(p: ParagraphRow) {
  const t = p.text.replace(/\s+/g, " ").trim();
  const preview = t.length > PREVIEW_CHARS ? `${t.slice(0, PREVIEW_CHARS)}…` : t;
  return `[${p.idx}] ${preview}`;
}

function catalogWindows(paragraphs: ParagraphRow[]) {
  const windows: ParagraphRow[][] = [];
  let current: ParagraphRow[] = [];
  let size = 0;
  for (const p of paragraphs) {
    const len = catalogLine(p).length + 1;
    if (current.length && size + len > WINDOW_CHARS) {
      windows.push(current);
      current = [];
      size = 0;
    }
    current.push(p);
    size += len;
  }
  if (current.length) windows.push(current);
  return windows;
}

async function stampChapters(bookId: string, paragraphs: ParagraphRow[], rawStarts: number[]) {
  const idxs = paragraphs.map((p) => p.idx);
  const tags = tagChapterChunks(idxs, rawStarts);
  const admin = createAdminClient();
  const starts = normalizeChapterStarts(new Set(idxs), rawStarts);
  const lastIdx = idxs.at(-1) ?? 0;

  await admin.from("book_music_paragraphs").update({ is_heading: false }).eq("book_id", bookId);

  const bounds = [idxs[0] ?? 0, ...starts.slice(1), lastIdx + 1];
  for (let c = 0; c < bounds.length - 1; c++) {
    const from = bounds[c];
    const to = bounds[c + 1] - 1;
    if (to < from) continue;
    const { error } = await admin
      .from("book_music_paragraphs")
      .update({ chapter_idx: c })
      .eq("book_id", bookId)
      .gte("idx", from)
      .lte("idx", to);
    if (error) throw new Error(`chapter_idx update failed: ${error.message}`);
  }

  if (starts.length) {
    const { error } = await admin
      .from("book_music_paragraphs")
      .update({ is_heading: true })
      .eq("book_id", bookId)
      .in("idx", starts);
    if (error) throw new Error(`is_heading update failed: ${error.message}`);
  }

  return { chapters: starts.length ? (tags.at(-1)?.chapterIdx ?? 0) + 1 : 1, starts };
}

export const chaptersStep: StepFn = async (ctx, { progress, deadline }) => {
  const book = await getBook(ctx.bookId);
  const paragraphs = await fetchParagraphs(ctx.bookId);
  if (!paragraphs.length) {
    await logEvent(ctx, "chapters", "info", "Paragraf yok, bölüm işaretlenmedi");
    await progress(1);
    return;
  }

  const windows = catalogWindows(paragraphs);
  const checkpoint = stepCheckpoint<number[]>(ctx, book, "chapters");
  const all: number[] = [];

  for (let w = 0; w < windows.length; w++) {
    const cached = await checkpoint.get(w);
    if (cached) {
      all.push(...cached);
      await progress((w + 1) / windows.length, `Pencere ${w + 1}/${windows.length}`);
      continue;
    }
    checkDeadline(deadline);
    const window = windows[w];
    const first = window[0].idx;
    const last = window.at(-1)!.idx;
    const result = await trackedGenerateObject({
      ctx,
      step: "chapters",
      model: models.sceneAnalysis,
      schema: ChapterWindow,
      system: CHAPTERS_SYSTEM,
      thinking: thinking.chapters,
      prompt: `BOOK: ${book.title}${book.author ? `\nAUTHOR: ${book.author}` : ""}\nWINDOW ${w + 1}/${windows.length}: paragraphs ${first}..${last}\n\n${window.map(catalogLine).join("\n")}`,
      meta: { kind: "chapters", window: w, firstParagraph: first, lastParagraph: last },
    });
    const valid = new Set(window.map((p) => p.idx));
    const starts = normalizeChapterStarts(valid, result.starts);
    await checkpoint.set(w, starts);
    all.push(...starts);
    await progress((w + 1) / windows.length, `Pencere ${w + 1}/${windows.length}`);
  }

  const stamped = await stampChapters(ctx.bookId, paragraphs, all);
  await logEvent(ctx, "chapters", "info", "Bölümler paragraf chunk'larına yazıldı", {
    chapters: stamped.chapters,
    starts: stamped.starts,
    windows: windows.length,
  });
};
