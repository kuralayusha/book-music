import "server-only";
import { elevenMusic, elevenSfx, ELEVENLABS_MUSIC_MODEL, ELEVENLABS_SFX_MODEL, ELEVENLABS_THEME_MS } from "./elevenlabs";
import type { AudioMusicBackend, AudioSfxBackend } from "./types";

export type { AudioMusicBackend, AudioSfxBackend } from "./types";

export const audioModels = {
  music: ELEVENLABS_MUSIC_MODEL,
  sfx: ELEVENLABS_SFX_MODEL,
} as const;

export const AMBIENCE_LOOP_SECONDS = 20;
/** Theme length for reading underscore loops (seconds). */
export const THEME_DURATION_SECONDS = ELEVENLABS_THEME_MS / 1000;
/** Extra audio generated during the seamless-loop glue pass. */
export const THEME_LOOP_GLUE_SECONDS = 13;

export function parseMusicBackend(_value?: string | null): AudioMusicBackend {
  return "elevenlabs";
}

export function parseSfxBackend(_value?: string | null): AudioSfxBackend {
  return "elevenlabs";
}

export const musicProvider = (_backend?: AudioMusicBackend) => elevenMusic();

export const sfxProvider = (_backend?: AudioSfxBackend) => elevenSfx();

export function musicModelId(_backend?: AudioMusicBackend) {
  return audioModels.music;
}

export function sfxModelId(_backend?: AudioSfxBackend) {
  return audioModels.sfx;
}
