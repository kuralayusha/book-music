import "server-only";
import { cosineSimilarity } from "ai";
import { createAdminClient } from "@/lib/supabase/admin";
import { models } from "@/lib/ai/models";
import { embeddingToSql, trackedEmbedMany } from "@/lib/ai/tracked";
import type { PipelineContext } from "@/lib/pipeline/context";
import { higherTier, namesOverlap, slugifyName, uniqueAliases, type CharacterTier } from "./names";

export const WORK_MATCH = 0.78;

export type MergedCharacter = {
  canonicalName: string;
  aliases: string[];
  tier: CharacterTier;
  role: string;
  voice: string;
  importance: number;
  chunks: { sceneIdx: number; summary: string; quote: string | null }[];
};

type WorkRow = {
  id: string;
  canonical_title: string;
  author: string | null;
  embedding: number[] | string | null;
};

function parseEmbedding(value: number[] | string | null): number[] | null {
  if (!value) return null;
  if (Array.isArray(value)) return value;
  try {
    return JSON.parse(value) as number[];
  } catch {
    return null;
  }
}

export async function clearBookCharacterIndex(bookId: string) {
  const admin = createAdminClient();
  await admin.from("book_music_character_chunks").delete().eq("book_id", bookId);
  await admin.from("book_music_character_books").delete().eq("book_id", bookId);
  await admin.from("book_music_work_books").delete().eq("book_id", bookId);
}

export async function matchOrCreateWork(
  ctx: PipelineContext,
  identity: { canonicalTitle: string; author: string; fingerprint: string },
  embedding: number[],
) {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("book_music_works")
    .select("id, canonical_title, author, embedding")
    .eq("user_id", ctx.userId);
  if (error) throw new Error(`works fetch failed: ${error.message}`);

  let best: { id: string; score: number } | null = null;
  for (const row of (data ?? []) as WorkRow[]) {
    const vec = parseEmbedding(row.embedding);
    if (!vec) continue;
    const score = cosineSimilarity(embedding, vec);
    if (!best || score > best.score) best = { id: row.id, score };
  }

  if (best && best.score >= WORK_MATCH) return best.id;

  const { data: created, error: insertError } = await admin
    .from("book_music_works")
    .insert({
      user_id: ctx.userId,
      canonical_title: identity.canonicalTitle,
      author: identity.author || null,
      fingerprint: { text: identity.fingerprint, author: identity.author },
      embedding: embeddingToSql(embedding),
    })
    .select("id")
    .single();
  if (insertError) throw new Error(`work insert failed: ${insertError.message}`);
  return created.id as string;
}

export async function attachBookToWork(ctx: PipelineContext, workId: string) {
  const admin = createAdminClient();
  const { error } = await admin.from("book_music_work_books").insert({
    work_id: workId,
    book_id: ctx.bookId,
    user_id: ctx.userId,
  });
  if (error) throw new Error(`work_books insert failed: ${error.message}`);
}

export async function upsertWorkCharacters(ctx: PipelineContext, workId: string, merged: MergedCharacter[]) {
  const admin = createAdminClient();
  const { data: existing, error } = await admin
    .from("book_music_characters")
    .select("id, canonical_name, aliases, tier, importance, voice, slug")
    .eq("work_id", workId);
  if (error) throw new Error(`characters fetch failed: ${error.message}`);

  const usedSlugs = new Set((existing ?? []).map((c) => c.slug as string));
  const out: { characterId: string; merged: MergedCharacter }[] = [];

  for (const person of merged) {
    const names = uniqueAliases([person.canonicalName], person.aliases);
    const candidates = (existing ?? []).filter((row) =>
      namesOverlap(names, [row.canonical_name as string, ...((row.aliases as string[]) ?? [])]),
    );
    // Prefer canonical↔canonical; if several alias hits, skip merge (avoid family collapse).
    const match =
      candidates.find((row) => namesOverlap([person.canonicalName], [row.canonical_name as string])) ??
      (candidates.length === 1 ? candidates[0] : undefined);

    if (match) {
      const aliases = uniqueAliases(names, (match.aliases as string[]) ?? []);
      const { error: updError } = await admin
        .from("book_music_characters")
        .update({
          aliases,
          tier: higherTier(person.tier, match.tier as CharacterTier),
          importance: Math.max(person.importance, Number(match.importance) || 0),
          voice: (match.voice as string | null) || person.voice,
        })
        .eq("id", match.id);
      if (updError) throw new Error(`character update failed: ${updError.message}`);
      out.push({ characterId: match.id as string, merged: person });
      continue;
    }

    let slug = slugifyName(person.canonicalName);
    let n = 2;
    while (usedSlugs.has(slug)) slug = `${slugifyName(person.canonicalName)}_${n++}`;
    usedSlugs.add(slug);

    const { data: created, error: insertError } = await admin
      .from("book_music_characters")
      .insert({
        work_id: workId,
        user_id: ctx.userId,
        canonical_name: person.canonicalName,
        slug,
        aliases: names,
        tier: person.tier,
        importance: person.importance,
        voice: person.voice,
      })
      .select("id")
      .single();
    if (insertError) throw new Error(`character insert failed: ${insertError.message}`);
    out.push({ characterId: created.id as string, merged: person });
  }

  return out;
}

export async function writeBookKnowledge(
  ctx: PipelineContext,
  rows: { characterId: string; merged: MergedCharacter }[],
) {
  const admin = createAdminClient();
  const chunkRows: {
    character_id: string;
    book_id: string;
    user_id: string;
    scene_idx: number;
    summary: string;
    quote: string | null;
    embedding: string | null;
  }[] = [];

  for (const row of rows) {
    const { error } = await admin.from("book_music_character_books").upsert({
      character_id: row.characterId,
      book_id: ctx.bookId,
      user_id: ctx.userId,
      local_name: row.merged.canonicalName,
      role: row.merged.role,
      scene_count: row.merged.chunks.length,
    });
    if (error) throw new Error(`character_books upsert failed: ${error.message}`);

    for (const chunk of row.merged.chunks) {
      chunkRows.push({
        character_id: row.characterId,
        book_id: ctx.bookId,
        user_id: ctx.userId,
        scene_idx: chunk.sceneIdx,
        summary: chunk.summary,
        quote: chunk.quote,
        embedding: null,
      });
    }
  }

  if (!chunkRows.length) return;

  const texts = chunkRows.map((c) => c.summary);
  const embeddings: number[][] = [];
  const batch = 80;
  for (let i = 0; i < texts.length; i += batch) {
    const part = await trackedEmbedMany({
      ctx,
      step: "characters",
      model: models.embed,
      values: texts.slice(i, i + batch),
      meta: { kind: "character_chunks", from: i },
    });
    embeddings.push(...part);
  }

  const { error: chunkError } = await admin.from("book_music_character_chunks").insert(
    chunkRows.map((row, i) => ({
      ...row,
      embedding: embeddings[i] ? embeddingToSql(embeddings[i]) : null,
    })),
  );
  if (chunkError) throw new Error(`character_chunks insert failed: ${chunkError.message}`);
}
