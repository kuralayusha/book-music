import "server-only";
import { PIPELINES, type StepOf } from "@/lib/pipeline/types";
import { isLocationBed, type BedKey } from "@/lib/ai/ambience";
import { EMOTION_THEME_KEYS } from "@/lib/ai/emotions";
import {
  AMBIENCE_LOOP_SECONDS,
  musicModelId,
  sfxModelId,
  THEME_DURATION_SECONDS,
  THEME_LOOP_GLUE_SECONDS,
  type AudioMusicBackend,
  type AudioSfxBackend,
} from "./index";
import { audioCost } from "./prices";
import { ambienceTracks, emotionThemeTracks, locationLayerMap, soundLocations, usedBeds } from "./store";

export type AudioStep = StepOf<"audio">;

/** Agentic orchestra (chef + ~7 specialists + ≤2 revisions). */
export const DIRECTOR_ESTIMATE_USD = 0.25;

export type AudioEstimateOpts = {
  only?: AudioStep[] | null;
  music?: AudioMusicBackend;
  emotionMusic?: AudioMusicBackend;
  sfx?: AudioSfxBackend;
};

export type AudioEstimate = {
  steps: AudioStep[];
  totalUsd: number;
  directorUsd: number;
  themeUsd: number;
  themeLoopUsd: number;
  emotionThemesUsd: number;
  ambienceUsd: number;
  musicBackend: AudioMusicBackend;
  emotionMusicBackend: AudioMusicBackend;
  sfxBackend: AudioSfxBackend;
  musicModel: string;
  emotionMusicModel: string;
  sfxModel: string;
  usedBeds: BedKey[];
  reusedBeds: BedKey[];
  newBeds: BedKey[];
  locationBeds: number;
  emotionThemesToGenerate: number;
};

export function parseAudioSteps(value: string | null): AudioStep[] | null {
  if (!value) return null;
  const steps = value.split(",").filter((s): s is AudioStep => (PIPELINES.audio as readonly string[]).includes(s));
  return steps.length ? steps : null;
}

export async function estimateAudio(bookId: string, opts: AudioEstimateOpts | AudioStep[] | null = {}): Promise<AudioEstimate> {
  const normalized: AudioEstimateOpts = Array.isArray(opts) || opts === null ? { only: opts } : opts;
  const steps = normalized.only ?? [...PIPELINES.audio];
  const redesign = steps.includes("sound_identity");
  const locations = redesign ? new Map() : await soundLocations(bookId);
  const beds = await usedBeds(bookId, locationLayerMap(locations));
  const existing = await ambienceTracks(bookId, beds, redesign ? new Map() : locations);
  const newBeds = beds.filter((b) => !existing.has(b));

  const musicModel = musicModelId();
  const emotionMusicModel = musicModelId();
  const sfxModel = sfxModelId();
  const directorUsd = redesign ? DIRECTOR_ESTIMATE_USD : 0;
  const themeUsd = steps.includes("theme") ? audioCost(musicModel, THEME_DURATION_SECONDS) ?? 0 : 0;
  // Glue pass ≈ two motif slices (~20s) + glue (~5s) billed as ~25s of generation.
  const themeLoopUsd = steps.includes("theme_loop")
    ? audioCost(musicModel, THEME_LOOP_GLUE_SECONDS + 20) ?? 0
    : 0;

  let emotionThemesToGenerate = 0;
  let emotionThemesUsd = 0;
  if (steps.includes("emotion_themes")) {
    if (redesign) {
      emotionThemesToGenerate = EMOTION_THEME_KEYS.length;
    } else {
      const ready = await emotionThemeTracks(bookId);
      emotionThemesToGenerate = EMOTION_THEME_KEYS.length - ready.size;
    }
    emotionThemesUsd = emotionThemesToGenerate * (audioCost(emotionMusicModel, THEME_DURATION_SECONDS) ?? 0);
  }

  const ambienceUsd = steps.includes("ambience")
    ? newBeds.length * (audioCost(sfxModel, AMBIENCE_LOOP_SECONDS) ?? 0)
    : 0;

  return {
    steps,
    totalUsd: directorUsd + themeUsd + themeLoopUsd + emotionThemesUsd + ambienceUsd,
    directorUsd,
    themeUsd,
    themeLoopUsd,
    emotionThemesUsd,
    ambienceUsd,
    musicBackend: "elevenlabs",
    emotionMusicBackend: "elevenlabs",
    sfxBackend: "elevenlabs",
    musicModel,
    emotionMusicModel,
    sfxModel,
    usedBeds: beds,
    reusedBeds: [...existing.keys()],
    newBeds,
    locationBeds: beds.filter(isLocationBed).length,
    emotionThemesToGenerate,
  };
}
