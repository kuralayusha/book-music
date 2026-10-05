import "server-only";
import { ElevenLabsClient } from "@elevenlabs/elevenlabs-js";
import type {
  AudioResult,
  CompositionChunk,
  CompositionPlanInput,
  ConditionStrength,
  MusicInput,
  MusicProvider,
  SfxInput,
  SfxProvider,
} from "./types";
import { createLimiter } from "@/lib/utils/limit";

export const ELEVENLABS_MUSIC_MODEL = "elevenlabs/music_v2_5";
export const ELEVENLABS_SFX_MODEL = "elevenlabs/sound-effects/v2";
/** Theme length for reading underscore loops. */
export const ELEVENLABS_THEME_MS = 45_000;
/** Middle slice of the theme used as conditioning / loop reference. */
export const ELEVENLABS_MOTIF_RANGE = { startMs: 8_000, endMs: 28_000 } as const;
/** Glue chunk duration for seamless loop pass. */
export const ELEVENLABS_LOOP_GLUE_MS = 5_000;

const limits = { music: createLimiter(2), sfx: createLimiter(3) };

let client: ElevenLabsClient | null = null;

function eleven() {
  if (!process.env.ELEVENLABS_API_KEY) throw new Error("ELEVENLABS_API_KEY ayarlı değil (.env.local).");
  client ??= new ElevenLabsClient({ apiKey: process.env.ELEVENLABS_API_KEY });
  return client;
}

async function streamToArrayBuffer(stream: ReadableStream<Uint8Array>): Promise<ArrayBuffer> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) chunks.push(value);
  }
  const total = chunks.reduce((n, c) => n + c.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out.buffer;
}

function describeError(model: string, err: unknown) {
  const e = err as { statusCode?: number; message?: string; body?: unknown };
  const body = typeof e.body === "string" ? e.body : e.body ? JSON.stringify(e.body) : "";
  return new Error(`${model}: ${e.message ?? "Error"}${e.statusCode ? ` ${e.statusCode}` : ""}${body ? ` — ${body}` : ""}`);
}

function headerSongId(headers: Headers | undefined | null): string | null {
  if (!headers) return null;
  return headers.get("song-id") ?? headers.get("Song-Id") ?? null;
}

function toApiChunk(chunk: CompositionChunk) {
  const base: Record<string, unknown> = {
    text: chunk.text,
    durationMs: chunk.durationMs,
    positiveStyles: chunk.positiveStyles,
    negativeStyles: chunk.negativeStyles ?? [],
  };
  if (chunk.contextAdherence) base.contextAdherence = chunk.contextAdherence;
  if (chunk.conditioningRef) {
    base.conditioningRef = {
      songId: chunk.conditioningRef.songId,
      range: {
        startMs: chunk.conditioningRef.range.startMs,
        endMs: chunk.conditioningRef.range.endMs,
      },
    };
  }
  if (chunk.conditionStrength) base.conditionStrength = chunk.conditionStrength;
  return base;
}

function toApiPlan(plan: CompositionPlanInput) {
  return { chunks: plan.chunks.map(toApiChunk) };
}

async function composePlan(opts: {
  plan: CompositionPlanInput;
  storeForInpainting?: boolean;
}): Promise<AudioResult> {
  try {
    const { data: stream, rawResponse } = await eleven()
      .music.compose({
        compositionPlan: toApiPlan(opts.plan) as never,
        modelId: "music_v2_5",
        storeForInpainting: opts.storeForInpainting ?? false,
      })
      .withRawResponse();
    return {
      data: await streamToArrayBuffer(stream),
      mimeType: "audio/mpeg",
      provider: "elevenlabs",
      model: ELEVENLABS_MUSIC_MODEL,
      requestId: null,
      songId: headerSongId(rawResponse.headers),
    };
  } catch (err) {
    throw describeError(ELEVENLABS_MUSIC_MODEL, err);
  }
}

/** Apply conditioning_ref on the first generation chunk (and copy strength). */
export function withThemeConditioning(
  plan: CompositionPlanInput,
  songId: string,
  strength: ConditionStrength = "high",
  range = ELEVENLABS_MOTIF_RANGE,
): CompositionPlanInput {
  if (!plan.chunks.length) throw new Error("composition plan has no chunks");
  return {
    chunks: plan.chunks.map((c, i) =>
      i === 0
        ? {
            ...c,
            conditioningRef: { songId, range: { startMs: range.startMs, endMs: range.endMs } },
            conditionStrength: strength,
          }
        : {
            ...c,
            conditioningRef: { songId, range: { startMs: range.startMs, endMs: range.endMs } },
            conditionStrength: strength === "xhigh" ? "high" : strength,
          },
    ),
  };
}

/** Seamless-loop glue plan: motif | glue | motif (docs inpainting pattern). */
export function buildLoopGluePlanChunks(
  songId: string,
  styles: string[],
  negativeStyles: string[] = [],
): { chunks: Array<CompositionChunk | { songId: string; range: { startMs: number; endMs: number } }> } {
  const range = { startMs: ELEVENLABS_MOTIF_RANGE.startMs, endMs: ELEVENLABS_MOTIF_RANGE.endMs };
  const positives = [
    ...styles.slice(0, 8),
    "seamless loop",
    "continuous energy",
    "no fade-in",
    "no fade-out",
    "instrumental only",
    "great production quality",
  ];
  const negatives = [
    ...negativeStyles,
    "vocals",
    "lyrics",
    "singing",
    "drums",
    "drops",
    "long silence",
    "fade-in",
    "fade-out",
    "dramatic ending",
  ];
  return {
    chunks: [
      { songId, range },
      {
        text: "[Glue] Smooth join from end of motif back to start; same key and instruments; steady soft reading underscore",
        durationMs: ELEVENLABS_LOOP_GLUE_MS,
        positiveStyles: positives,
        negativeStyles: negatives,
        contextAdherence: "high",
        conditioningRef: { songId, range },
        conditionStrength: "high",
      },
      { songId, range },
    ],
  };
}

export function elevenMusic(): MusicProvider {
  return {
    provider: "elevenlabs",
    model: ELEVENLABS_MUSIC_MODEL,
    generateMusic: ({ prompt, negativePrompt }: MusicInput) =>
      limits.music(async () => {
        const full = `${prompt}${negativePrompt ? `\n\nAvoid: ${negativePrompt}.` : ""}`;
        try {
          const { data: stream, rawResponse } = await eleven()
            .music.compose({
              prompt: full,
              musicLengthMs: ELEVENLABS_THEME_MS,
              forceInstrumental: true,
              modelId: "music_v2_5",
              storeForInpainting: true,
            })
            .withRawResponse();
          return {
            data: await streamToArrayBuffer(stream),
            mimeType: "audio/mpeg",
            provider: "elevenlabs",
            model: ELEVENLABS_MUSIC_MODEL,
            requestId: null,
            songId: headerSongId(rawResponse.headers),
          };
        } catch (err) {
          throw describeError(ELEVENLABS_MUSIC_MODEL, err);
        }
      }),
    generateMusicFromPlan: ({ plan, storeForInpainting }) =>
      limits.music(() => composePlan({ plan, storeForInpainting })),
  };
}

/** Compose a loop-glue plan that mixes audio-ref chunks with a generation chunk. */
export async function composeLoopGlue(opts: {
  songId: string;
  styles: string[];
  negativeStyles?: string[];
}): Promise<AudioResult> {
  return limits.music(async () => {
    const plan = buildLoopGluePlanChunks(opts.songId, opts.styles, opts.negativeStyles);
    try {
      const { data: stream, rawResponse } = await eleven()
        .music.compose({
          compositionPlan: { chunks: plan.chunks as never },
          modelId: "music_v2_5",
          storeForInpainting: true,
        })
        .withRawResponse();
      return {
        data: await streamToArrayBuffer(stream),
        mimeType: "audio/mpeg",
        provider: "elevenlabs",
        model: ELEVENLABS_MUSIC_MODEL,
        requestId: null,
        songId: headerSongId(rawResponse.headers),
      };
    } catch (err) {
      throw describeError(ELEVENLABS_MUSIC_MODEL, err);
    }
  });
}

export function elevenSfx(): SfxProvider {
  return {
    provider: "elevenlabs",
    model: ELEVENLABS_SFX_MODEL,
    generateSfx: ({ prompt, durationSec, loop }: SfxInput) =>
      limits.sfx(async () => {
        try {
          const stream = await eleven().textToSoundEffects.convert({
            text: prompt,
            durationSeconds: durationSec,
            loop,
            promptInfluence: 0.5,
            modelId: "eleven_text_to_sound_v2",
          });
          return {
            data: await streamToArrayBuffer(stream),
            mimeType: "audio/mpeg",
            provider: "elevenlabs",
            model: ELEVENLABS_SFX_MODEL,
            requestId: null,
          };
        } catch (err) {
          throw describeError(ELEVENLABS_SFX_MODEL, err);
        }
      }),
  };
}
