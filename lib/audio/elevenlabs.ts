import "server-only";
import { ElevenLabsClient } from "@elevenlabs/elevenlabs-js";
import type { MusicInput, MusicProvider, SfxInput, SfxProvider } from "./types";
import { createLimiter } from "@/lib/utils/limit";

export const ELEVENLABS_MUSIC_MODEL = "elevenlabs/music_v2_5";
export const ELEVENLABS_SFX_MODEL = "elevenlabs/sound-effects/v2";
/** Theme length for reading underscore loops. */
export const ELEVENLABS_THEME_MS = 45_000;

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

export function elevenMusic(): MusicProvider {
  return {
    provider: "elevenlabs",
    model: ELEVENLABS_MUSIC_MODEL,
    generateMusic: ({ prompt, negativePrompt }: MusicInput) =>
      limits.music(async () => {
        const full = `${prompt}${negativePrompt ? `\n\nAvoid: ${negativePrompt}.` : ""}`;
        try {
          const stream = await eleven().music.compose({
            prompt: full,
            musicLengthMs: ELEVENLABS_THEME_MS,
            forceInstrumental: true,
            modelId: "music_v2_5",
          });
          return {
            data: await streamToArrayBuffer(stream),
            mimeType: "audio/mpeg",
            provider: "elevenlabs",
            model: ELEVENLABS_MUSIC_MODEL,
            requestId: null,
          };
        } catch (err) {
          throw describeError(ELEVENLABS_MUSIC_MODEL, err);
        }
      }),
  };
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
