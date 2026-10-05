export type AudioResult = {
  data: ArrayBuffer;
  mimeType: string;
  provider: string;
  model: string;
  requestId: string | null;
  /** ElevenLabs song id when store_for_inpainting was true (header song-id). */
  songId?: string | null;
};

export type MusicInput = { prompt: string; negativePrompt?: string };
export type SfxInput = { prompt: string; durationSec: number; loop: boolean };

export type AudioMusicBackend = "elevenlabs";
export type AudioSfxBackend = "elevenlabs";

export type CompositionChunk = {
  text: string;
  durationMs: number;
  positiveStyles: string[];
  negativeStyles?: string[];
  contextAdherence?: "low" | "medium" | "high";
  conditioningRef?: { songId: string; range: { startMs: number; endMs: number } };
  conditionStrength?: "low" | "medium" | "high" | "xhigh";
};

export type CompositionPlanInput = { chunks: CompositionChunk[] };

export type ConditionStrength = NonNullable<CompositionChunk["conditionStrength"]>;

export interface MusicProvider {
  readonly provider: string;
  readonly model: string;
  generateMusic(input: MusicInput): Promise<AudioResult>;
  /** Level-C: composition plan (+ optional store for inpainting / conditioning). */
  generateMusicFromPlan(input: {
    plan: CompositionPlanInput;
    storeForInpainting?: boolean;
  }): Promise<AudioResult>;
}

export interface SfxProvider {
  readonly provider: string;
  readonly model: string;
  generateSfx(input: SfxInput): Promise<AudioResult>;
}
