import { createHash } from "node:crypto";
import { joinParagraphs } from "@/lib/ingest/paragraphs";
import { logEvent } from "../context";
import { fetchParagraphs, getBook, loadSourceText } from "../data";
import type { StepFn } from "../types";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

export const integrityStep: StepFn = async (ctx, { progress }) => {
  const book = await getBook(ctx.bookId);
  const { normalized } = await loadSourceText(book, ctx);
  const rebuilt = joinParagraphs(await fetchParagraphs(ctx.bookId));

  const sourceHash = sha(normalized);
  const rebuiltHash = sha(rebuilt);

  if (sourceHash !== rebuiltHash) {
    let offset = 0;
    while (offset < normalized.length && normalized[offset] === rebuilt[offset]) offset++;
    await logEvent(ctx, "integrity", "error", "Metin bütünlüğü bozuk", {
      sourceChars: normalized.length,
      rebuiltChars: rebuilt.length,
      firstMismatchOffset: offset,
      sourceSnippet: normalized.slice(Math.max(0, offset - 40), offset + 40),
      rebuiltSnippet: rebuilt.slice(Math.max(0, offset - 40), offset + 40),
    });
    throw new Error(`Integrity check failed at offset ${offset}`);
  }

  await logEvent(ctx, "integrity", "info", "Metin bütünlüğü doğrulandı (birebir aynı)", {
    chars: normalized.length,
    sha256: sourceHash,
  });
  await progress(1);
};
