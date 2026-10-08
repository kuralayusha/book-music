import "server-only";
import { cosineSimilarity } from "ai";
import { createAdminClient } from "@/lib/supabase/admin";
import { models } from "@/lib/ai/models";
import { trackedEmbedMany } from "@/lib/ai/tracked";
import type { PipelineContext } from "@/lib/pipeline/context";

const TOP_K = 12;
const FETCH_LIMIT = 400;

function parseEmbedding(value: unknown): number[] | null {
  if (Array.isArray(value) && value.every((n) => typeof n === "number")) return value as number[];
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as unknown;
      if (Array.isArray(parsed)) return parsed as number[];
    } catch {
      return null;
    }
  }
  return null;
}

export type RetrievedChunk = {
  bookId: string;
  bookTitle: string;
  sceneIdx: number;
  summary: string;
  quote: string | null;
};

export async function retrieveCharacterChunks(
  ctx: PipelineContext,
  characterId: string,
  query: string,
  allowedBookIds: string[],
): Promise<RetrievedChunk[]> {
  if (!allowedBookIds.length) return [];
  const admin = createAdminClient();
  const [embedding] = await trackedEmbedMany({
    ctx,
    step: "chat",
    model: models.embed,
    values: [query],
    meta: { kind: "chat_query", characterId },
  });

  const { data, error } = await admin
    .from("book_music_character_chunks")
    .select("book_id, scene_idx, summary, quote, embedding")
    .eq("character_id", characterId)
    .in("book_id", allowedBookIds)
    .limit(FETCH_LIMIT);
  if (error) throw new Error(`chunk fetch failed: ${error.message}`);

  const { data: books } = await admin
    .from("book_music_books")
    .select("id, title")
    .in("id", allowedBookIds);
  const titles = new Map((books ?? []).map((b) => [b.id as string, b.title as string]));

  const ranked = (data ?? [])
    .map((row) => {
      const vec = parseEmbedding(row.embedding);
      const score = vec ? cosineSimilarity(embedding, vec) : 0;
      return {
        bookId: row.book_id as string,
        bookTitle: titles.get(row.book_id as string) ?? "kitap",
        sceneIdx: row.scene_idx as number,
        summary: row.summary as string,
        quote: (row.quote as string | null) ?? null,
        score,
      };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, TOP_K);

  return ranked.map(({ score: _s, ...rest }) => rest);
}
