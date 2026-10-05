import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { BookProfile } from "@/lib/ai/schemas";
import {
  asSceneInfo,
  locationLayersFromPrompts,
  OTHER_LOCATION,
  parseSoundLayerPrompts,
  sceneLayers,
  type AmbienceBed,
  type BedKey,
  type SceneInfo,
  type SoundBed,
  type Weather,
} from "@/lib/ai/ambience";
import { dominantEmotion, type EmotionThemeKey } from "@/lib/ai/emotions";

export type Distribution<K extends string = string> = Array<{ key: K; count: number; share: number }>;

export type BookStats = {
  profile: BookProfile | null;
  paragraphCount: number;
  chapterCount: number;
  sceneCount: number;
  infoSceneCount: number;
  legacyScenes: number;
  avgParagraphsPerScene: number;
  indoorShare: number;
  locations: Array<{
    id: string;
    slug: string;
    name: string;
    type: string;
    scenes: number;
    share: number;
    hasSound: boolean;
    /** AI-written ambient layer prompts. */
    layers: string[];
  }>;
  otherShare: number;
  beds: Distribution<string>;
  weather: Distribution<Weather>;
  weatherChanges: number;
  scenes: Array<{
    idx: number;
    paragraphs: number;
    location: string | null;
    locationName: string | null;
    bed: AmbienceBed | null;
    beds: BedKey[];
    weather: Weather | null;
    emotion: EmotionThemeKey | null;
    info: SceneInfo | null;
  }>;
};

function distribution<K extends string>(values: K[]): Distribution<K> {
  const counts = new Map<K, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  const total = values.length || 1;
  return [...counts]
    .map(([key, count]) => ({ key, count, share: count / total }))
    .sort((a, b) => b.count - a.count);
}

export async function getBookStats(supabase: SupabaseClient, bookId: string): Promise<BookStats> {
  const [{ data: book }, { data: scenes }, { data: locations }, { data: lastChapter }] = await Promise.all([
    supabase.from("book_music_books").select("profile, paragraph_count").eq("id", bookId).single(),
    supabase.from("book_music_scenes").select("idx, start_paragraph, end_paragraph, analysis").eq("book_id", bookId).order("idx"),
    supabase
      .from("book_music_locations")
      .select("id, slug, name, type, scene_count, paragraph_share, sound_prompt, sound_layers")
      .eq("book_id", bookId)
      .order("paragraph_share", { ascending: false }),
    supabase.from("book_music_paragraphs").select("chapter_idx").eq("book_id", bookId).order("idx", { ascending: false }).limit(1).maybeSingle(),
  ]);

  const layerMap = new Map<string, ReturnType<typeof locationLayersFromPrompts>>();
  for (const l of locations ?? []) {
    const prompts = parseSoundLayerPrompts(l.sound_layers);
    if (prompts.length) layerMap.set(l.slug as string, locationLayersFromPrompts(l.slug as string, prompts));
  }

  const rows = (scenes ?? []).map((s) => {
    const info = asSceneInfo(s.analysis);
    const resolved = sceneLayers(info, layerMap);
    return {
      ...s,
      info,
      paragraphs: s.end_paragraph - s.start_paragraph + 1,
      beds: resolved.beds,
      weather: resolved.weather,
      emotion: dominantEmotion(info?.emotions),
    };
  });
  const infos = rows.flatMap((r) => (r.info ? [r.info] : []));
  const totalParagraphs = rows.reduce((n, r) => n + r.paragraphs, 0) || 1;
  const nameBySlug = new Map((locations ?? []).map((l) => [l.slug as string, l.name as string]));
  const resolvedBeds = rows.flatMap((r) => r.beds);

  return {
    profile: (book?.profile as BookProfile | null) ?? null,
    paragraphCount: book?.paragraph_count ?? 0,
    chapterCount: lastChapter ? (lastChapter.chapter_idx ?? 0) + 1 : 0,
    sceneCount: rows.length,
    infoSceneCount: infos.length,
    legacyScenes: rows.filter((r) => r.analysis && !r.info).length,
    avgParagraphsPerScene: rows.length ? totalParagraphs / rows.length : 0,
    indoorShare: infos.length ? infos.filter((a) => a.indoor).length / infos.length : 0,
    locations: (locations ?? []).map((l) => {
      const layers = parseSoundLayerPrompts(l.sound_layers);
      return {
        id: l.id,
        slug: l.slug,
        name: l.name,
        type: l.type ?? "",
        scenes: l.scene_count,
        share: l.paragraph_share,
        hasSound: layers.length > 0,
        layers,
      };
    }),
    otherShare: rows.filter((r) => r.info?.location === OTHER_LOCATION).reduce((n, r) => n + r.paragraphs, 0) / totalParagraphs,
    beds: distribution(
      resolvedBeds.length
        ? resolvedBeds
        : (infos.map((a) => a.bed).filter((b) => b !== "none") as SoundBed[]),
    ),
    weather: distribution(infos.map((a) => a.weather).filter((w) => w !== "none")),
    weatherChanges: infos.reduce((n, a, i) => (i > 0 && a.weather !== infos[i - 1].weather ? n + 1 : n), 0),
    scenes: rows.map((r) => ({
      idx: r.idx,
      paragraphs: r.paragraphs,
      location: r.info?.location ?? null,
      locationName: (r.info && nameBySlug.get(r.info.location)) ?? r.info?.locationName ?? null,
      bed: r.info?.bed ?? null,
      beds: r.beds,
      weather: r.info?.weather ?? null,
      emotion: r.emotion,
      info: r.info,
    })),
  };
}
