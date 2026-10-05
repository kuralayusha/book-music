export type AudioResult = {
  data: ArrayBuffer;
  mimeType: string;
  provider: string;
  model: string;
  requestId: string | null;
};

export type MusicInput = { prompt: string; negativePrompt?: string };
export type SfxInput = { prompt: string; durationSec: number; loop: boolean };

export type AudioMusicBackend = "fal" | "elevenlabs";
export type AudioSfxBackend = "fal" | "elevenlabs";

export interface MusicProvider {
  readonly provider: string;
  readonly model: string;
  generateMusic(input: MusicInput): Promise<AudioResult>;
}

export interface SfxProvider {
  readonly provider: string;
  readonly model: string;
  generateSfx(input: SfxInput): Promise<AudioResult>;
}
