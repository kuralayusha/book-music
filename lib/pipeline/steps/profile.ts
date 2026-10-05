import { models, thinking } from "@/lib/ai/models";
import { CHUNK_SUMMARY_SYSTEM, PROFILE_SYSTEM } from "@/lib/ai/prompts";
import { BookProfile, ChunkSummary } from "@/lib/ai/schemas";
import { trackedGenerateObject } from "@/lib/ai/tracked";
import { mapWithConcurrency } from "@/lib/utils/limit";
import { logEvent } from "../context";
import { estimateTokens, fetchParagraphs, formatParagraphs, getBook, stepCheckpoint, updateBook } from "../data";
import { checkDeadline, type StepFn } from "../types";
import { windowParagraphs } from "../windows";

export const MAX_DIRECT_TOKENS = 700_000;
export const SUMMARY_WINDOW_CHARS = 400_000;

export const profileStep: StepFn = async (ctx, { progress, deadline }) => {
  const book = await getBook(ctx.bookId);
  const paragraphs = await fetchParagraphs(ctx.bookId);
  const fullText = formatParagraphs(paragraphs);
  const tokens = estimateTokens(fullText.length);
  const header = `Title: ${book.title}${book.author ? `\nAuthor: ${book.author}` : ""}`;

  let prompt: string;
  if (tokens <= MAX_DIRECT_TOKENS) {
    await logEvent(ctx, "profile", "info", "Kitabın tamamı tek seferde analiz ediliyor", { estimatedTokens: tokens });
    prompt = `${header}\n\nBOOK TEXT:\n${fullText}`;
  } else {
    const windows = windowParagraphs(paragraphs, SUMMARY_WINDOW_CHARS);
    await logEvent(ctx, "profile", "info", "Kitap uzun; önce bölüm özetleri çıkarılıyor", {
      estimatedTokens: tokens,
      windows: windows.length,
    });
    const checkpoint = stepCheckpoint<ChunkSummary>(ctx, book, "profile");
    let doneCount = 0;
    const summaries = await mapWithConcurrency(windows, 3, async (w, i) => {
      const cached = await checkpoint.get(i);
      if (cached) {
        doneCount++;
        return cached;
      }
      checkDeadline(deadline);
      const summary = await trackedGenerateObject({
        ctx,
        step: "profile",
        model: models.sceneAnalysis,
        schema: ChunkSummary,
        system: CHUNK_SUMMARY_SYSTEM,
        thinking: thinking.profile,
        prompt: `${header}\nPart ${i + 1} of ${windows.length}\n\n${formatParagraphs(w)}`,
        meta: { kind: "chunk_summary", window: i, firstParagraph: w[0].idx, lastParagraph: w.at(-1)!.idx },
      });
      await checkpoint.set(i, summary);
      await progress((++doneCount / windows.length) * 0.8, `Özet ${doneCount}/${windows.length}`);
      return summary;
    });
    prompt = `${header}\n\nThe book is summarized part by part below.\n\n${summaries
      .map((s, i) => `PART ${i + 1}\n${JSON.stringify(s)}`)
      .join("\n\n")}`;
  }

  const profile = await trackedGenerateObject({
    ctx,
    step: "profile",
    model: models.sceneAnalysis,
    schema: BookProfile,
    system: PROFILE_SYSTEM,
    thinking: thinking.profile,
    prompt,
    meta: { kind: "book_profile", estimatedTokens: estimateTokens(prompt.length) },
  });

  await updateBook(ctx.bookId, { profile, language: profile.language });
  await logEvent(ctx, "profile", "info", "Kitap profili hazır", {
    genre: profile.genre,
    era: profile.era,
    fantastical: profile.world.fantastical,
    majorLocations: profile.majorLocations.map((l) => l.slug),
    characters: profile.mainCharacters.length,
  });
  await progress(1);
};
