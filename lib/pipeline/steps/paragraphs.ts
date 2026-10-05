import { createAdminClient } from "@/lib/supabase/admin";
import { splitParagraphs, MAX_PARAGRAPH_CHARS } from "@/lib/ingest/paragraphs";
import { logEvent } from "../context";
import { getBook, loadSourceText, updateBook } from "../data";
import type { StepFn } from "../types";

const BATCH = 500;

export const paragraphsStep: StepFn = async (ctx, { progress }) => {
  const admin = createAdminClient();
  const book = await getBook(ctx.bookId);
  const source = await loadSourceText(book, ctx);
  const paragraphs = splitParagraphs(source.normalized, new Set(source.headings));

  const { error: delError } = await admin.from("book_music_paragraphs").delete().eq("book_id", ctx.bookId);
  if (delError) throw new Error(delError.message);

  for (let i = 0; i < paragraphs.length; i += BATCH) {
    const batch = paragraphs.slice(i, i + BATCH).map((p) => ({
      book_id: ctx.bookId,
      user_id: ctx.userId,
      idx: p.idx,
      text: p.text,
      separator: p.separator,
      chapter_idx: p.chapterIdx,
      is_heading: p.isHeading,
    }));
    const { error } = await admin.from("book_music_paragraphs").insert(batch);
    if (error) throw new Error(`paragraph insert failed: ${error.message}`);
    await progress(Math.min(1, (i + BATCH) / paragraphs.length), `${Math.min(i + BATCH, paragraphs.length)}/${paragraphs.length}`);
  }

  const headings = paragraphs.filter((p) => p.isHeading).length;
  const longest = paragraphs.reduce((max, p) => Math.max(max, p.text.length), 0);
  await updateBook(ctx.bookId, { paragraph_count: paragraphs.length });
  await logEvent(ctx, "paragraphs", "info", "Paragraflar kaydedildi", {
    paragraphs: paragraphs.length,
    headings,
    chapters: (paragraphs.at(-1)?.chapterIdx ?? 0) + 1,
    longestParagraphChars: longest,
    splitThreshold: MAX_PARAGRAPH_CHARS,
  });
};
