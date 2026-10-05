import { createAdminClient } from "@/lib/supabase/admin";
import { models, thinking } from "@/lib/ai/models";
import { SCENES_SYSTEM } from "@/lib/ai/prompts";
import { majorLocationsOf, SceneWindow, type MajorLocation, type SceneSlice } from "@/lib/ai/schemas";
import { OTHER_LOCATION, type SceneInfo } from "@/lib/ai/ambience";
import { clampEmotionScores, emptyEmotions, normalizeEmotionsBookWide } from "@/lib/ai/emotions";
import { trackedGenerateObject } from "@/lib/ai/tracked";
import { wordCount } from "@/lib/ingest/paragraphs";
import { logEvent } from "../context";
import { fetchParagraphs, formatParagraphs, getBook, stepCheckpoint, type BookRow, type ParagraphRow } from "../data";
import { checkDeadline, type StepFn } from "../types";
import { windowParagraphs } from "../windows";

export const WINDOW_CHARS = 140_000;
const MIN_SCENE_PARAGRAPHS = 2;
const MIN_SCENE_WORDS = 150;

type Boundary = { start: number; slice: SceneSlice };

/** Identical for every window so the provider can reuse it as a cached prefix. */
function fixedPrefix(book: BookRow, locations: MajorLocation[]) {
  const p = book.profile;
  return [
    `BOOK: ${book.title}`,
    p && `BOOK PROFILE: ${JSON.stringify({ genre: p.genre, era: p.era, world: p.world, synopsis: p.synopsis })}`,
    `MAJOR LOCATIONS (use these slugs; anything else is "other"):\n${
      locations.length ? locations.map((l) => `- ${l.slug}: ${l.name} (${l.type}) ${l.description}`).join("\n") : "(none)"
    }`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** Clamps model output to valid, ascending, gap-free boundaries inside the window. */
function normalizeBoundaries(window: ParagraphRow[], raw: SceneSlice[], slugs: Set<string>) {
  const first = window[0].idx;
  const last = window.at(-1)!.idx;
  const issues: string[] = [];

  const starts = new Map<number, SceneSlice>();
  for (const s of raw) {
    if (s.startParagraph < first || s.startParagraph > last) {
      issues.push(`out_of_range:${s.startParagraph}`);
      continue;
    }
    if (starts.has(s.startParagraph)) issues.push(`duplicate:${s.startParagraph}`);
    if (s.location !== OTHER_LOCATION && !slugs.has(s.location)) {
      issues.push(`unknown_location:${s.location}`);
      s.otherLocationName ??= s.location;
      s.location = OTHER_LOCATION;
    }
    starts.set(s.startParagraph, s);
  }
  if (!starts.has(first)) {
    issues.push(`missing_first:${first}`);
    const firstAfter = [...starts.entries()].sort((a, b) => a[0] - b[0])[0]?.[1];
    if (firstAfter) starts.set(first, { ...firstAfter, startParagraph: first, reason: "window start" });
  }
  if (raw.some((s, i) => i > 0 && s.startParagraph <= raw[i - 1].startParagraph)) issues.push("not_ascending");

  const boundaries = [...starts.entries()].sort((a, b) => a[0] - b[0]).map(([start, slice]) => ({ start, slice }));
  return { boundaries, issues };
}

/** Same ambient layer → safe to fold a short scene into its neighbour. */
function sameSoundWorld(a: SceneSlice, b: SceneSlice) {
  if (a.location !== b.location || a.indoor !== b.indoor || a.bed !== b.bed || a.weather !== b.weather) return false;
  if (a.location === OTHER_LOCATION && (a.otherLocationName ?? "") !== (b.otherLocationName ?? "")) return false;
  return true;
}

/**
 * Folds scenes that are too short into a neighbour — but never across a place,
 * indoor/outdoor, bed or weather change (that would play the wrong ambience).
 */
function mergeShortScenes(paragraphs: ParagraphRow[], boundaries: Boundary[]) {
  const byIdx = new Map(paragraphs.map((p) => [p.idx, p]));
  const lastIdx = paragraphs.at(-1)!.idx;
  const result = [...boundaries];

  const sceneStats = (i: number) => {
    const start = result[i].start;
    const end = i + 1 < result.length ? result[i + 1].start - 1 : lastIdx;
    let words = 0;
    let count = 0;
    for (let k = start; k <= end; k++) {
      const p = byIdx.get(k);
      if (!p || p.is_heading) continue;
      words += wordCount(p.text);
      count++;
    }
    return { words, count };
  };

  let merged = 0;
  let skippedDifferentWorld = 0;
  for (let i = 0; i < result.length && result.length > 1; ) {
    const { words, count } = sceneStats(i);
    if (count >= MIN_SCENE_PARAGRAPHS && words >= MIN_SCENE_WORDS) {
      i++;
      continue;
    }

    const cur = result[i].slice;
    const canNext = i + 1 < result.length && sameSoundWorld(cur, result[i + 1].slice);
    const canPrev = i > 0 && sameSoundWorld(cur, result[i - 1].slice);

    if (canNext) {
      const nextWords = sceneStats(i + 1).words;
      const keep = nextWords > words ? result[i + 1].slice : result[i].slice;
      result.splice(i, 2, { start: result[i].start, slice: keep });
      merged++;
      continue;
    }
    if (canPrev) {
      const prevWords = sceneStats(i - 1).words;
      const keep = prevWords >= words ? result[i - 1].slice : result[i].slice;
      const start = result[i - 1].start;
      result.splice(i - 1, 2, { start, slice: keep });
      merged++;
      i = Math.max(0, i - 1);
      continue;
    }

    // Keep the short scene: merging would glue two different sound worlds.
    skippedDifferentWorld++;
    i++;
  }
  return { boundaries: result, merged, skippedDifferentWorld };
}

function toSceneInfo(slice: SceneSlice, locations: Map<string, MajorLocation>, emotions = emptyEmotions()): SceneInfo {
  const major = locations.get(slice.location);
  return {
    version: 3,
    location: major ? major.slug : OTHER_LOCATION,
    locationName: major?.name ?? slice.otherLocationName ?? slice.locationType,
    locationType: slice.locationType || major?.type || "",
    indoor: slice.indoor,
    bed: slice.bed,
    weather: slice.weather,
    emotions,
    summary: slice.summary,
  };
}

export const scenesStep: StepFn = async (ctx, { progress, deadline }) => {
  const admin = createAdminClient();
  const book = await getBook(ctx.bookId);
  const paragraphs = await fetchParagraphs(ctx.bookId);
  const windows = windowParagraphs(paragraphs, WINDOW_CHARS);
  const locations = majorLocationsOf(book.profile);
  const bySlug = new Map(locations.map((l) => [l.slug, l]));
  const prefix = fixedPrefix(book, locations);

  await logEvent(ctx, "scenes", "info", "Sahne çıkarma başladı", {
    windows: windows.length,
    paragraphs: paragraphs.length,
    majorLocations: locations.length,
  });

  const checkpoint = stepCheckpoint<Boundary[]>(ctx, book, "scenes");
  const all: Boundary[] = [];
  for (let w = 0; w < windows.length; w++) {
    const cached = await checkpoint.get(w);
    if (cached) {
      all.push(...cached);
      continue;
    }
    checkDeadline(deadline);
    const window = windows[w];
    const previous = w > 0 ? windows[w - 1].slice(-3) : [];
    const previousScene = all.at(-1)?.slice;
    const prompt = [
      prefix,
      previous.length
        ? `PREVIOUS CONTEXT (already split; its last scene is at ${previousScene?.location ?? "?"}, do not return these ids):\n${formatParagraphs(previous)}`
        : "",
      `WINDOW ${w + 1}/${windows.length}: paragraphs ${window[0].idx}..${window.at(-1)!.idx}\n\n${formatParagraphs(window)}`,
    ]
      .filter(Boolean)
      .join("\n\n");

    let result: SceneWindow | null = null;
    let normalized: ReturnType<typeof normalizeBoundaries> | null = null;
    for (let attempt = 1; attempt <= 2; attempt++) {
      result = await trackedGenerateObject({
        ctx,
        step: "scenes",
        model: models.sceneAnalysis,
        schema: SceneWindow,
        system: SCENES_SYSTEM,
        prompt,
        thinking: thinking.scenes,
        meta: { window: w, firstParagraph: window[0].idx, lastParagraph: window.at(-1)!.idx, validationAttempt: attempt },
      });
      normalized = normalizeBoundaries(window, result.scenes, new Set(bySlug.keys()));
      const outOfRange = normalized.issues.filter((i) => i.startsWith("out_of_range")).length;
      if (normalized.boundaries.length > 0 && outOfRange < result.scenes.length / 2) break;
      await logEvent(ctx, "scenes", "warn", "Geçersiz sahne sınırları, pencere yeniden isteniyor", { window: w, issues: normalized.issues });
    }
    if (!normalized!.boundaries.length) throw new Error(`Pencere ${w + 1} için geçerli sahne dönmedi`);
    if (normalized!.issues.length) {
      await logEvent(ctx, "scenes", "warn", "Sahne sınırları düzeltildi", { window: w, issues: normalized!.issues });
    }

    let boundaries = normalized!.boundaries;
    if (all.length && result!.firstSceneContinuesPrevious) {
      boundaries = boundaries.slice(1);
    }
    all.push(...boundaries);
    await checkpoint.set(w, boundaries);
    await progress((w + 1) / windows.length, `Pencere ${w + 1}/${windows.length}`);
  }

  if (all[0].start !== paragraphs[0].idx) all[0] = { ...all[0], start: paragraphs[0].idx };
  const { boundaries, merged, skippedDifferentWorld } = mergeShortScenes(paragraphs, all);
  const lastIdx = paragraphs.at(-1)!.idx;

  const rawEmotions = boundaries.map((b) => clampEmotionScores(b.slice.emotions));
  const normalizedEmotions = normalizeEmotionsBookWide(rawEmotions);

  await admin.from("book_music_scenes").delete().eq("book_id", ctx.bookId);
  const rows = boundaries.map((b, i) => ({
    book_id: ctx.bookId,
    user_id: ctx.userId,
    idx: i,
    start_paragraph: b.start,
    end_paragraph: i + 1 < boundaries.length ? boundaries[i + 1].start - 1 : lastIdx,
    boundary_reason: b.slice.reason,
    analysis: toSceneInfo(b.slice, bySlug, normalizedEmotions[i]),
    summary: b.slice.summary,
  }));
  const { error } = await admin.from("book_music_scenes").insert(rows);
  if (error) throw new Error(`scene insert failed: ${error.message}`);

  const lengths = rows.map((r) => r.end_paragraph - r.start_paragraph + 1);
  const other = rows.filter((r) => r.analysis.location === OTHER_LOCATION).length;
  const longScenes = rows.filter((r) => r.end_paragraph - r.start_paragraph + 1 >= 15).length;
  await logEvent(ctx, "scenes", "info", "Sahneler kaydedildi", {
    scenes: rows.length,
    rawBoundaries: all.length,
    mergedShortScenes: merged,
    skippedMergeDifferentWorld: skippedDifferentWorld,
    otherLocationScenes: other,
    weatherScenes: rows.filter((r) => r.analysis.weather !== "none").length,
    longScenes,
    avgParagraphsPerScene: Math.round(lengths.reduce((a, b) => a + b, 0) / lengths.length),
    minParagraphs: Math.min(...lengths),
    maxParagraphs: Math.max(...lengths),
    emotionsNormalized: true,
  });
};
