import "server-only";
import { falMusic, falSfx } from "./fal";
import { elevenMusic, elevenSfx, ELEVENLABS_MUSIC_MODEL, ELEVENLABS_SFX_MODEL, ELEVENLABS_THEME_MS } from "./elevenlabs";
import type { AudioMusicBackend, AudioSfxBackend } from "./types";

export type { AudioMusicBackend, AudioSfxBackend } from "./types";

export const audioModels = {
  music: {
    fal: process.env.MODEL_MUSIC ?? "fal-ai/lyria3/pro",
    elevenlabs: ELEVENLABS_MUSIC_MODEL,
  },
  sfx: {
    fal: process.env.MODEL_SFX ?? "fal-ai/elevenlabs/sound-effects/v2",
    elevenlabs: ELEVENLABS_SFX_MODEL,
  },
} as const;

export const AMBIENCE_LOOP_SECONDS = 20;
export const THEME_DURATION_SECONDS = {
  fal: undefined as number | undefined,
  elevenlabs: ELEVENLABS_THEME_MS / 1000,
} as const;

export function parseMusicBackend(value: string | null | undefined): AudioMusicBackend {
  return value === "elevenlabs" ? "elevenlabs" : "fal";
}

export function parseSfxBackend(value: string | null | undefined): AudioSfxBackend {
  return value === "elevenlabs" ? "elevenlabs" : "fal";
}

export const musicProvider = (backend: AudioMusicBackend = "fal") =>
  backend === "elevenlabs" ? elevenMusic() : falMusic(audioModels.music.fal);

export const sfxProvider = (backend: AudioSfxBackend = "fal") =>
  backend === "elevenlabs" ? elevenSfx() : falSfx(audioModels.sfx.fal);

export function musicModelId(backend: AudioMusicBackend) {
  return audioModels.music[backend];
}

export function sfxModelId(backend: AudioSfxBackend) {
  return audioModels.sfx[backend];
}
