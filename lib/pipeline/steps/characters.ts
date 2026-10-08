import { models, thinking } from "@/lib/ai/models";
import { CHARACTER_WINDOW_SYSTEM, WORK_IDENTITY_SYSTEM } from "@/lib/ai/prompts";
import { CharacterWindow, WorkIdentity, type CharacterAppearance } from "@/lib/ai/schemas";
import { trackedEmbedMany, trackedGenerateObject } from "@/lib/ai/tracked";
import { logEvent } from "../context";
import { fetchParagraphs, fetchScenes, formatParagraphs, getBook, stepCheckpoint, type ParagraphRow, type SceneRow } from "../data";
import { checkDeadline, type StepFn } from "../types";
import { mapWithConcurrency } from "@/lib/utils/limit";
import {
  attachBookToWork,
  clearBookCharacterIndex,
  matchOrCreateWork,
  upsertWorkCharacters,
  writeBookKnowledge,
  type MergedCharacter,
} from "@/lib/characters/persist";
import { higherTier, namesOverlap, uniqueAliases, type CharacterTier } from "@/lib/characters/names";

const WINDOW_CHARS = 80_000;

function sceneChars(scene: SceneRow, byIdx: Map<number, ParagraphRow>) {
  let n = 0;
  for (let i = scene.start_paragraph; i <= scene.end_paragraph; i++) n += byIdx.get(i)?.text.length ?? 0;
  return n;
}

function windowScenes(scenes: SceneRow[], byIdx: Map<number, ParagraphRow>) {
  const windows: SceneRow[][] = [];
  let current: SceneRow[] = [];
  let size = 0;
  for (const scene of scenes) {
    const chars = sceneChars(scene, byIdx) || 1;
    if (current.length && size + chars > WINDOW_CHARS) {
      windows.push(current);
      current = [];
      size = 0;
    }
    current.push(scene);
    size += chars;
  }
  if (current.length) windows.push(current);
  return windows;
}

function paragraphsFor(scenes: SceneRow[], all: ParagraphRow[]) {
  const min = scenes[0].start_paragraph;
  const max = scenes.at(-1)!.end_paragraph;
  return all.filter((p) => p.idx >= min && p.idx <= max);
}

function mergeAppearances(rows: CharacterAppearance[]): MergedCharacter[] {
  const groups: MergedCharacter[] = [];
  for (const row of rows) {
    const aliases = uniqueAliases([row.name], row.aliases);
    const hit = groups.find((g) => namesOverlap(aliases, uniqueAliases([g.canonicalName], g.aliases)));
    const chunk = { sceneIdx: row.sceneIdx, summary: row.summary, quote: row.quote };
    if (hit) {
      hit.aliases = uniqueAliases(hit.aliases, aliases);
      hit.tier = higherTier(hit.tier, row.tier);
      if (row.role.length > hit.role.length) hit.role = row.role;
      if (row.voice.length > hit.voice.length) hit.voice = row.voice;
      if (!hit.chunks.some((c) => c.sceneIdx === chunk.sceneIdx)) hit.chunks.push(chunk);
      hit.importance = hit.chunks.length;
      continue;
    }
    groups.push({
      canonicalName: row.name,
      aliases,
      tier: row.tier as CharacterTier,
      role: row.role,
      voice: row.voice,
      importance: 1,
      chunks: [chunk],
    });
  }
  for (const g of groups) g.importance = g.chunks.length;
  groups.sort((a, b) => b.importance - a.importance);
  return groups;
}

export const charactersStep: StepFn = async (ctx, { progress, deadline }) => {
  const book = await getBook(ctx.bookId);
  const [paragraphs, scenes] = await Promise.all([fetchParagraphs(ctx.bookId), fetchScenes(ctx.bookId)]);
  if (!scenes.length) throw new Error("Önce kitabın metin işlemi tamamlanmalı (sahneler yok).");

  await clearBookCharacterIndex(ctx.bookId);
  await progress(0.02, "Önceki karakter indeksi temizlendi");

  const byIdx = new Map(paragraphs.map((p) => [p.idx, p]));
  const windows = windowScenes(scenes, byIdx);
  const checkpoint = stepCheckpoint<CharacterAppearance[]>(ctx, book, "characters");
  const header = `Title: ${book.title}${book.author ? `\nAuthor: ${book.author}` : ""}\nLanguage: ${book.language ?? "unknown"}`;
  let doneCount = 0;
  const appearances = (
    await mapWithConcurrency(windows, 3, async (w, i) => {
      const cached = await checkpoint.get(i);
      if (cached) {
        doneCount++;
        return cached;
      }
      checkDeadline(deadline);
      const allowed = new Set(w.map((s) => s.idx));
      const result = await trackedGenerateObject({
        ctx,
        step: "characters",
        model: models.sceneAnalysis,
        schema: CharacterWindow,
        system: CHARACTER_WINDOW_SYSTEM,
        thinking: thinking.characters,
        prompt: `${header}\nPart ${i + 1} of ${windows.length}\nScenes ${w[0].idx}–${w.at(-1)!.idx}\n\n${formatParagraphs(paragraphsFor(w, paragraphs))}`,
        meta: { kind: "character_window", window: i, firstScene: w[0].idx, lastScene: w.at(-1)!.idx },
      });
      const kept = result.appearances.filter((a) => allowed.has(a.sceneIdx));
      await checkpoint.set(i, kept);
      await progress(0.05 + (++doneCount / windows.length) * 0.7, `Pencere ${doneCount}/${windows.length}`);
      return kept;
    })
  ).flat();

  const merged = mergeAppearances(appearances);
  await logEvent(ctx, "characters", "info", "Karakterler birleştirildi", { count: merged.length, windows: windows.length });

  const identity = await trackedGenerateObject({
    ctx,
    step: "characters",
    model: models.sceneAnalysis,
    schema: WorkIdentity,
    system: WORK_IDENTITY_SYSTEM,
    thinking: thinking.characters,
    prompt: `${header}\nSynopsis: ${book.profile?.synopsis ?? ""}\nWorld: ${JSON.stringify(book.profile?.world ?? {})}\nCast:\n${merged
      .slice(0, 20)
      .map((c) => `- ${c.canonicalName} (${c.tier}) ${c.role}`)
      .join("\n")}`,
    meta: { kind: "work_identity" },
  });

  const [workEmbedding] = await trackedEmbedMany({
    ctx,
    step: "characters",
    model: models.embed,
    values: [`${identity.canonicalTitle}\n${identity.author}\n${identity.fingerprint}`],
    meta: { kind: "work_embedding" },
  });

  const workId = await matchOrCreateWork(ctx, identity, workEmbedding);
  await attachBookToWork(ctx, workId);
  const linked = await upsertWorkCharacters(ctx, workId, merged);
  await progress(0.85, "Karakterler esere bağlandı");
  await writeBookKnowledge(ctx, linked);

  const named = linked.map((r) => r.merged.canonicalName);
  await logEvent(ctx, "characters", "info", "Karakter indeksi hazır", {
    work: identity.canonicalTitle,
    characters: named.length,
    chunks: merged.reduce((n, c) => n + c.chunks.length, 0),
  });
  await progress(1);
}
