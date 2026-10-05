import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { AUDIO_BUCKET } from "@/lib/constants";
import {
  AMBIENCE_SFX,
  asSceneInfo,
  isLocationBed,
  locationLayersFromPrompts,
  parseSoundLayerPrompts,
  sceneLayers,
  type BedKey,
  type LocationLayer,
  type SoundBed,
} from "@/lib/ai/ambience";
import {
  EMOTION_THEME_KEYS,
  emotionBed,
  emotionFromBed,
  isEmotionBed,
  type EmotionThemeKey,
} from "@/lib/ai/emotions";

export type AudioTrack = {
  id: string;
  user_id: string;
  book_id: string | null;
  scope: "book" | "global";
  kind: "theme" | "ambience";
  bed: string | null;
  prompt: string;
  model: string;
  storage_path: string | null;
  bytes: number | null;
  cost_usd: number | null;
  status: "running" | "ready" | "failed";
  selected: boolean;
  meta: {
    sourceBookId?: string;
    soundPrompt?: string;
    emotion?: string;
    location?: string;
    layerIndex?: number;
    elevenlabsSongId?: string;
    conditionedFromSongId?: string;
  } | null;
  created_at: string;
};

export const TRACK_COLUMNS =
  "id, user_id, book_id, scope, kind, bed, prompt, model, storage_path, bytes, cost_usd, status, selected, meta, created_at";

const SIGNED_URL_SECONDS = 60 * 60;

export const SOUND_LOCATION_RULES = { minScenes: 2, minParagraphShare: 0.03, singleSceneShare: 0.08, max: 10 } as const;

export type LocationRow = {
  id: string;
  slug: string;
  name: string;
  type: string | null;
  description: string | null;
  scene_count: number;
  paragraph_share: number;
  sound_prompt: string | null;
  /** AI-written SFX prompt strings for this place. */
  sound_layers: string[];
};

export async function bookLocations(bookId: string): Promise<LocationRow[]> {
  const { data, error } = await createAdminClient()
    .from("book_music_locations")
    .select("id, slug, name, type, description, scene_count, paragraph_share, sound_prompt, sound_layers")
    .eq("book_id", bookId)
    .order("paragraph_share", { ascending: false });
  if (error) throw new Error(`location fetch failed: ${error.message}`);
  return (data ?? []).map((l) => ({
    id: l.id as string,
    slug: l.slug as string,
    name: l.name as string,
    type: (l.type as string | null) ?? null,
    description: (l.description as string | null) ?? null,
    scene_count: l.scene_count as number,
    paragraph_share: l.paragraph_share as number,
    sound_prompt: (l.sound_prompt as string | null) ?? null,
    sound_layers: parseSoundLayerPrompts(l.sound_layers),
  }));
}

export function soundEligible(locations: LocationRow[]) {
  const { minScenes, minParagraphShare, singleSceneShare, max } = SOUND_LOCATION_RULES;
  return locations
    .filter((l) => l.scene_count > 0 && l.paragraph_share >= minParagraphShare)
    .filter((l) => l.scene_count >= minScenes || l.paragraph_share >= singleSceneShare)
    .slice(0, max);
}

export type SoundLocation = { slug: string; name: string; layers: LocationLayer[] };

export async function soundLocations(bookId: string): Promise<Map<string, SoundLocation>> {
  const { data, error } = await createAdminClient()
    .from("book_music_locations")
    .select("slug, name, sound_layers")
    .eq("book_id", bookId);
  if (error) throw new Error(`location fetch failed: ${error.message}`);
  const map = new Map<string, SoundLocation>();
  for (const l of data ?? []) {
    const prompts = parseSoundLayerPrompts(l.sound_layers);
    if (!prompts.length) continue;
    map.set(l.slug, { slug: l.slug, name: l.name, layers: locationLayersFromPrompts(l.slug, prompts) });
  }
  return map;
}

export function locationLayerMap(locations: ReadonlyMap<string, SoundLocation>): Map<string, readonly LocationLayer[]> {
  return new Map([...locations.values()].map((l) => [l.slug, l.layers]));
}

export function layerLabelMap(locations: ReadonlyMap<string, SoundLocation>): Map<string, string> {
  const labels = new Map<string, string>();
  for (const loc of locations.values()) {
    for (const layer of loc.layers) {
      const short = layer.prompt.length > 48 ? `${layer.prompt.slice(0, 45)}…` : layer.prompt;
      labels.set(layer.bed, `${loc.name}: ${short}`);
    }
  }
  return labels;
}

/** Distinct beds that will play: AI location layers + catalog/weather fallbacks. */
export async function usedBeds(
  bookId: string,
  locationLayers: ReadonlyMap<string, readonly LocationLayer[]>,
): Promise<BedKey[]> {
  const { data, error } = await createAdminClient()
    .from("book_music_scenes")
    .select("analysis")
    .eq("book_id", bookId);
  if (error) throw new Error(`scene fetch failed: ${error.message}`);
  const beds = new Set<BedKey>();
  for (const s of data ?? []) {
    const { beds: place, weather } = sceneLayers(asSceneInfo(s.analysis), locationLayers);
    for (const b of place) beds.add(b);
    if (weather) beds.add(weather);
  }
  return [...beds].sort((a, b) => Number(isLocationBed(b)) - Number(isLocationBed(a)) || a.localeCompare(b));
}

/**
 * Ready ambience track per bed. Shared catalog from global library; AI location
 * layers and magical are book-scoped and must match the current prompt.
 */
export async function ambienceTracks(
  bookId: string,
  beds: readonly BedKey[],
  locations: ReadonlyMap<string, SoundLocation> = new Map(),
) {
  const result = new Map<BedKey, AudioTrack>();
  if (!beds.length) return result;
  const promptByBed = new Map<string, string>();
  for (const loc of locations.values()) {
    for (const layer of loc.layers) promptByBed.set(layer.bed, layer.prompt);
  }

  const { data, error } = await createAdminClient()
    .from("book_music_audio_tracks")
    .select(TRACK_COLUMNS)
    .eq("kind", "ambience")
    .eq("status", "ready")
    .in("bed", [...beds])
    .or(`scope.eq.global,book_id.eq.${bookId}`)
    .order("created_at", { ascending: false });
  if (error) throw new Error(`track fetch failed: ${error.message}`);
  for (const t of (data ?? []) as AudioTrack[]) {
    const bed = t.bed as BedKey;
    if (result.has(bed)) continue;
    if (isLocationBed(bed)) {
      const want = promptByBed.get(bed);
      if (t.scope !== "book" || !want || t.meta?.soundPrompt !== want) continue;
    } else {
      const wantGlobal = AMBIENCE_SFX[bed as SoundBed]?.shared ?? false;
      if ((t.scope === "global") !== wantGlobal) continue;
    }
    result.set(bed, t);
  }
  return result;
}

export async function selectedTheme(bookId: string): Promise<AudioTrack | null> {
  const { data } = await createAdminClient()
    .from("book_music_audio_tracks")
    .select(TRACK_COLUMNS)
    .eq("book_id", bookId)
    .eq("kind", "theme")
    .eq("status", "ready")
    .eq("selected", true)
    .is("bed", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return (data as AudioTrack | null) ?? null;
}

export async function emotionThemeTracks(bookId: string): Promise<Map<EmotionThemeKey, AudioTrack>> {
  const { data, error } = await createAdminClient()
    .from("book_music_audio_tracks")
    .select(TRACK_COLUMNS)
    .eq("book_id", bookId)
    .eq("kind", "theme")
    .eq("status", "ready")
    .in(
      "bed",
      EMOTION_THEME_KEYS.map((e) => emotionBed(e)),
    )
    .order("created_at", { ascending: false });
  if (error) throw new Error(`emotion theme fetch failed: ${error.message}`);
  const result = new Map<EmotionThemeKey, AudioTrack>();
  for (const t of (data ?? []) as AudioTrack[]) {
    if (!isEmotionBed(t.bed)) continue;
    const emotion = emotionFromBed(t.bed);
    if (!result.has(emotion)) result.set(emotion, t);
  }
  return result;
}

export type AudioStatus = {
  theme: AudioTrack | null;
  emotionThemes: Map<EmotionThemeKey, AudioTrack>;
  missingEmotions: EmotionThemeKey[];
  locations: Map<string, SoundLocation>;
  beds: BedKey[];
  tracks: Map<BedKey, AudioTrack>;
  missingBeds: BedKey[];
};

export async function audioStatus(bookId: string): Promise<AudioStatus> {
  const [theme, emotionThemes, locations] = await Promise.all([
    selectedTheme(bookId),
    emotionThemeTracks(bookId),
    soundLocations(bookId),
  ]);
  const layers = locationLayerMap(locations);
  const beds = await usedBeds(bookId, layers);
  const tracks = await ambienceTracks(bookId, beds, locations);
  return {
    theme,
    emotionThemes,
    missingEmotions: EMOTION_THEME_KEYS.filter((e) => !emotionThemes.has(e)),
    locations,
    beds,
    tracks,
    missingBeds: beds.filter((b) => !tracks.has(b)),
  };
}

export async function uploadAudio(path: string, data: ArrayBuffer, mimeType: string) {
  const { error } = await createAdminClient()
    .storage.from(AUDIO_BUCKET)
    .upload(path, data, { contentType: mimeType, upsert: true });
  if (error) throw new Error(`audio upload failed: ${error.message}`);
}

export async function signedAudioUrls(paths: (string | null | undefined)[]) {
  const unique = [...new Set(paths.filter((p): p is string => !!p))];
  const urls = new Map<string, string>();
  if (!unique.length) return urls;
  const { data, error } = await createAdminClient()
    .storage.from(AUDIO_BUCKET)
    .createSignedUrls(unique, SIGNED_URL_SECONDS);
  if (error) throw new Error(`signed url failed: ${error.message}`);
  for (const row of data ?? []) if (row.path && row.signedUrl) urls.set(row.path, row.signedUrl);
  return urls;
}

export const fileExtension = (mimeType: string) =>
  mimeType.includes("wav") ? "wav" : mimeType.includes("ogg") ? "ogg" : "mp3";
