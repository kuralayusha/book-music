import "server-only";
import { createFalClient, type FalClient } from "@fal-ai/client";
import type { AudioResult, MusicInput, MusicProvider, SfxInput, SfxProvider } from "./types";
import { createLimiter } from "@/lib/utils/limit";

let client: FalClient | null = null;

/** fal queues per account; staying under these keeps several books from piling up requests. */
const limits = { music: createLimiter(2), sfx: createLimiter(3) };

function fal() {
  if (!process.env.FAL_KEY) throw new Error("FAL_KEY ayarlı değil (.env.local).");
  client ??= createFalClient({ credentials: process.env.FAL_KEY });
  return client;
}

type AudioOutput = { audio?: { url?: string; content_type?: string } };
type FalError = Error & { status?: number; body?: { detail?: unknown } };

/** fal errors carry their reason in `body.detail`, not in `message`. */
function describeFalError(model: string, err: unknown) {
  const e = err as FalError;
  const detail = e.body?.detail;
  const reason = Array.isArray(detail)
    ? detail.map((d: { loc?: string[]; msg?: string }) => `${d.loc?.slice(1).join(".") ?? ""}: ${d.msg ?? ""}`).join("; ")
    : typeof detail === "string"
      ? detail
      : e.message || JSON.stringify(e.body ?? null);
  return new Error(`${model}: ${e.name ?? "Error"}${e.status ? ` ${e.status}` : ""} — ${reason}`);
}

/** fal media URLs are temporary, so the file is downloaded right away. */
async function run(model: string, input: Record<string, unknown>): Promise<AudioResult> {
  const result = await fal()
    .subscribe(model, { input, logs: false })
    .catch((err) => {
      throw describeFalError(model, err);
    });
  const audio = (result.data as AudioOutput).audio;
  if (!audio?.url) throw new Error(`${model}: yanıtta ses dosyası yok`);
  const res = await fetch(audio.url);
  if (!res.ok) throw new Error(`${model}: ses indirilemedi (HTTP ${res.status})`);
  const type = (audio.content_type ?? res.headers.get("content-type") ?? "").toLowerCase();
  return {
    data: await res.arrayBuffer(),
    mimeType: type.includes("wav") ? "audio/wav" : type.includes("ogg") ? "audio/ogg" : "audio/mpeg",
    provider: "fal",
    model,
    requestId: result.requestId ?? null,
  };
}

export function falMusic(model: string): MusicProvider {
  return {
    provider: "fal",
    model,
    // Lyria 3 rejects negative_prompt (422), so exclusions go into the prompt text.
    generateMusic: ({ prompt, negativePrompt }: MusicInput) =>
      limits.music(() =>
        run(model, {
          prompt: `${prompt}\n\nInstrumental only, no vocals of any kind.${negativePrompt ? ` Avoid: ${negativePrompt}.` : ""}`,
        }),
      ),
  };
}

export function falSfx(model: string): SfxProvider {
  return {
    provider: "fal",
    model,
    generateSfx: ({ prompt, durationSec, loop }: SfxInput) =>
      limits.sfx(() =>
        run(model, {
          // fal ElevenLabs SFX rejects text longer than 450 characters.
          text: prompt.length > 450 ? prompt.slice(0, 450) : prompt,
          duration_seconds: durationSec,
          loop,
          prompt_influence: 0.5,
        }),
      ),
  };
}