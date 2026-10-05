import "server-only";
import { errorMessage, openCallRow, updateCallRow, type CallBase } from "@/lib/ai/tracked";
import { logEvent } from "@/lib/pipeline/context";
import { sleep } from "@/lib/utils/limit";
import { audioCost } from "./prices";
import type { AudioResult } from "./types";

type AudioCall = CallBase & {
  operation: "generateMusic" | "generateSfx";
  prompt: string;
  /** Billed seconds for per-second models. */
  durationSec?: number;
  generate: () => Promise<AudioResult>;
};

/** Same bookkeeping as LLM calls: one book_music_ai_calls row per attempt. */
export async function trackedGenerateAudio(call: AudioCall): Promise<AudioResult & { costUsd: number | null }> {
  const maxAttempts = call.maxAttempts ?? 2;
  const base = { ...call, meta: { ...(call.meta ?? {}), prompt: call.prompt } };
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const callId = await openCallRow(base, call.operation, attempt, call.prompt.length);
    const started = Date.now();
    try {
      const result = await call.generate();
      const costUsd = audioCost(call.model, call.durationSec);
      await updateCallRow(callId, {
        status: "success",
        provider_name: result.provider,
        generation_id: result.requestId,
        cost_usd: costUsd,
        cost_source: costUsd === null ? null : "price_table",
        duration_ms: Date.now() - started,
        finished_at: new Date().toISOString(),
        meta: { ...base.meta, bytes: result.data.byteLength, mimeType: result.mimeType, durationSec: call.durationSec },
      });
      return { ...result, costUsd };
    } catch (err) {
      lastError = err;
      await updateCallRow(callId, {
        status: "error",
        error: errorMessage(err),
        duration_ms: Date.now() - started,
        finished_at: new Date().toISOString(),
      });
      await logEvent(call.ctx, call.step, attempt < maxAttempts ? "warn" : "error",
        `Audio call failed (attempt ${attempt}/${maxAttempts})`,
        { model: call.model, error: errorMessage(err) });
      if (attempt < maxAttempts) await sleep(3000 * attempt);
    }
  }
  throw lastError;
}
