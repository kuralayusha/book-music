import { logEvent } from "../context";
import { extractSourceText, getBook, updateBook } from "../data";
import type { StepFn } from "../types";

export const SOURCE_TYPES = ["txt", "rtf", "pdf", "docx"];

export const parseStep: StepFn = async (ctx, { progress, deadline }) => {
  const book = await getBook(ctx.bookId);
  if (!SOURCE_TYPES.includes(book.source_type)) throw new Error(`Unsupported source type: ${book.source_type}`);

  const source = await extractSourceText(book, { ctx, deadline, progress });
  if (!source.normalized) throw new Error("Dosya boş.");
  if (source.text.includes("\uFFFD")) {
    await logEvent(ctx, "parse", "warn", "Metinde çözülemeyen karakterler (U+FFFD) var", {
      count: source.text.split("\uFFFD").length - 1,
    });
  }

  await updateBook(ctx.bookId, { current_step: "parse", char_count: source.normalized.length });
  await logEvent(ctx, "parse", "info", "Dosya okundu", {
    bytes: source.bytes,
    encoding: source.encoding,
    rawChars: source.text.length,
    normalizedChars: source.normalized.length,
    headings: source.headings.length || undefined,
  });
  await progress(1);
};
