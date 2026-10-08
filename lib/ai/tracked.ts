import "server-only";
import { gateway, generateText, embedMany, Output } from "ai";
import type { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { logEvent, type PipelineContext } from "@/lib/pipeline/context";
import { sleep } from "@/lib/utils/limit";
import { thinkingOptions, type ThinkingLevel, EMBEDDING_DIMS } from "./models";

export type CallBase = {
  ctx: PipelineContext;
  step: string;
  sceneIdx?: number;
  model: string;
  maxAttempts?: number;
  meta?: Record<string, unknown>;
};

type ObjectCall<T> = CallBase & {
  schema: z.ZodType<T>;
  system: string;
  prompt: string;
  temperature?: number;
  thinking?: ThinkingLevel;
};

const pendingCostLookups = new Set<Promise<void>>();

export async function flushCostLookups() {
  await Promise.allSettled([...pendingCostLookups]);
}

export function errorMessage(err: unknown) {
  if (err instanceof Error) return `${err.name}: ${err.message}`.slice(0, 4000);
  return String(err).slice(0, 4000);
}

function getGenerationId(providerMetadata: unknown): string | null {
  const id = (providerMetadata as { gateway?: { generationId?: unknown } } | undefined)
    ?.gateway?.generationId;
  return typeof id === "string" ? id : null;
}

export type CallOperation = "generateText" | "generateMusic" | "generateSfx" | "ocr" | "embedMany";

export async function openCallRow(base: CallBase, operation: CallOperation, attempt: number, promptChars: number) {
  const { data, error } = await createAdminClient()
    .from("book_music_ai_calls")
    .insert({
      run_id: base.ctx.runId,
      book_id: base.ctx.bookId,
      user_id: base.ctx.userId,
      step: base.step,
      scene_idx: base.sceneIdx ?? null,
      operation,
      model: base.model,
      attempt,
      prompt_chars: promptChars,
      meta: base.meta ?? {},
    })
    .select("id")
    .single();
  if (error) throw new Error(`ai_calls insert failed: ${error.message}`);
  return data.id as string;
}

export async function updateCallRow(id: string, patch: Record<string, unknown>) {
  const { error } = await createAdminClient()
    .from("book_music_ai_calls")
    .update(patch)
    .eq("id", id);
  if (error) console.error("ai_calls update failed", error.message);
}

let pricingCache: Map<string, { input: number; output: number }> | null = null;

/** Per-token USD prices from the AI Gateway model list (cached). */
export async function getPricing(model: string) {
  if (!pricingCache) {
    try {
      const { models } = await gateway.getAvailableModels();
      pricingCache = new Map(
        models
          .filter((m) => m.pricing)
          .map((m) => [
            m.id,
            { input: Number(m.pricing!.input), output: Number(m.pricing!.output) },
          ]),
      );
    } catch {
      return null;
    }
  }
  return pricingCache.get(model) ?? null;
}

async function estimateCost(callId: string, model: string, inputTokens: number, outputTokens: number) {
  const price = await getPricing(model);
  if (!price) return;
  await updateCallRow(callId, {
    cost_usd: inputTokens * price.input + outputTokens * price.output,
    cost_source: "estimated",
  });
}

export async function lookupGatewayCost(callId: string, generationId: string, maxTries = 8) {
  for (let i = 0; i < maxTries; i++) {
    try {
      const info = await gateway.getGenerationInfo({ id: generationId });
      await updateCallRow(callId, {
        cost_usd: info.totalCost,
        cost_source: "gateway",
        provider_name: info.providerName,
        latency_ms: Math.round(info.latency),
        cached_tokens: info.cachedTokens,
        reasoning_tokens: info.reasoningTokens,
        input_tokens: info.promptTokens,
        output_tokens: info.completionTokens,
      });
      return true;
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode;
      if (status !== 404 && i > 1) break;
      await sleep(1500 * (i + 1));
    }
  }
  return false;
}

function scheduleCost(callId: string, generationId: string | null, model: string, inputTokens: number, outputTokens: number) {
  const job = (async () => {
    const ok = generationId ? await lookupGatewayCost(callId, generationId) : false;
    if (!ok) await estimateCost(callId, model, inputTokens, outputTokens);
  })().catch((err) => console.error("cost lookup failed", err));
  pendingCostLookups.add(job);
  job.finally(() => pendingCostLookups.delete(job));
}

export async function trackedGenerateObject<T>(call: ObjectCall<T>): Promise<T> {
  const maxAttempts = call.maxAttempts ?? 3;
  let lastError: unknown;
  const base = { ...call, meta: { ...(call.meta ?? {}), thinking: call.thinking ?? "default" } };

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const callId = await openCallRow(base, "generateText", attempt, call.system.length + call.prompt.length);
    const started = Date.now();
    try {
      const result = await generateText({
        model: call.model,
        system: call.system,
        prompt: call.prompt,
        temperature: call.temperature,
        output: Output.object({ schema: call.schema }),
        providerOptions: thinkingOptions(call.thinking ?? "default"),
        maxRetries: 0,
      });
      const usage = result.usage;
      const generationId = getGenerationId(result.providerMetadata);
      await updateCallRow(callId, {
        status: "success",
        generation_id: generationId,
        input_tokens: usage.inputTokens ?? null,
        output_tokens: usage.outputTokens ?? null,
        reasoning_tokens: usage.outputTokenDetails?.reasoningTokens ?? null,
        cached_tokens: usage.inputTokenDetails?.cacheReadTokens ?? null,
        total_tokens: usage.totalTokens ?? null,
        finish_reason: result.finishReason,
        duration_ms: Date.now() - started,
        finished_at: new Date().toISOString(),
      });
      scheduleCost(callId, generationId, call.model, usage.inputTokens ?? 0, usage.outputTokens ?? 0);
      return result.output as T;
    } catch (err) {
      lastError = err;
      await updateCallRow(callId, {
        status: "error",
        error: errorMessage(err),
        duration_ms: Date.now() - started,
        finished_at: new Date().toISOString(),
      });
      await logEvent(call.ctx, call.step, attempt < maxAttempts ? "warn" : "error",
        `AI call failed (attempt ${attempt}/${maxAttempts})`,
        { model: call.model, sceneIdx: call.sceneIdx, error: errorMessage(err) });
      if (attempt < maxAttempts) await sleep(2000 * attempt);
    }
  }
  throw lastError;
}

type FileTextCall = CallBase & {
  system: string;
  prompt: string;
  file: { data: Uint8Array; mediaType: string };
  thinking?: ThinkingLevel;
};

/** Plain-text answer about an attached file (OCR); same bookkeeping as the other calls. */
export async function trackedGenerateFromFile(call: FileTextCall): Promise<{ text: string; finishReason: string }> {
  const maxAttempts = call.maxAttempts ?? 3;
  let lastError: unknown;
  const base = { ...call, meta: { ...(call.meta ?? {}), fileBytes: call.file.data.byteLength } };

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const callId = await openCallRow(base, "ocr", attempt, call.system.length + call.prompt.length);
    const started = Date.now();
    try {
      const result = await generateText({
        model: call.model,
        system: call.system,
        messages: [
          {
            role: "user",
            content: [
              { type: "file", data: call.file.data, mediaType: call.file.mediaType },
              { type: "text", text: call.prompt },
            ],
          },
        ],
        temperature: 0,
        providerOptions: thinkingOptions(call.thinking ?? "default"),
        maxRetries: 0,
      });
      const usage = result.usage;
      const generationId = getGenerationId(result.providerMetadata);
      await updateCallRow(callId, {
        status: "success",
        generation_id: generationId,
        input_tokens: usage.inputTokens ?? null,
        output_tokens: usage.outputTokens ?? null,
        reasoning_tokens: usage.outputTokenDetails?.reasoningTokens ?? null,
        total_tokens: usage.totalTokens ?? null,
        finish_reason: result.finishReason,
        duration_ms: Date.now() - started,
        finished_at: new Date().toISOString(),
      });
      scheduleCost(callId, generationId, call.model, usage.inputTokens ?? 0, usage.outputTokens ?? 0);
      return { text: result.text, finishReason: result.finishReason };
    } catch (err) {
      lastError = err;
      await updateCallRow(callId, {
        status: "error",
        error: errorMessage(err),
        duration_ms: Date.now() - started,
        finished_at: new Date().toISOString(),
      });
      await logEvent(call.ctx, call.step, attempt < maxAttempts ? "warn" : "error",
        `AI call failed (attempt ${attempt}/${maxAttempts})`,
        { model: call.model, error: errorMessage(err) });
      if (attempt < maxAttempts) await sleep(2000 * attempt);
    }
  }
  throw lastError;
}

function padOrTrimEmbedding(values: number[]) {
  if (values.length === EMBEDDING_DIMS) return values;
  if (values.length > EMBEDDING_DIMS) return values.slice(0, EMBEDDING_DIMS);
  return [...values, ...Array(EMBEDDING_DIMS - values.length).fill(0)];
}

export function embeddingToSql(values: number[]) {
  return `[${padOrTrimEmbedding(values).join(",")}]`;
}

type EmbedCall = CallBase & { values: string[] };

export async function trackedEmbedMany(call: EmbedCall): Promise<number[][]> {
  if (!call.values.length) return [];
  const maxAttempts = call.maxAttempts ?? 3;
  let lastError: unknown;
  const base = { ...call, meta: { ...(call.meta ?? {}), count: call.values.length } };

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const callId = await openCallRow(base, "embedMany", attempt, call.values.reduce((n, v) => n + v.length, 0));
    const started = Date.now();
    try {
      const result = await embedMany({
        model: call.model,
        values: call.values,
        maxRetries: 0,
        providerOptions: { google: { outputDimensionality: EMBEDDING_DIMS } },
      });
      const usage = result.usage;
      await updateCallRow(callId, {
        status: "success",
        input_tokens: usage.tokens ?? null,
        total_tokens: usage.tokens ?? null,
        duration_ms: Date.now() - started,
        finished_at: new Date().toISOString(),
      });
      scheduleCost(callId, null, call.model, usage.tokens ?? 0, 0);
      return result.embeddings.map(padOrTrimEmbedding);
    } catch (err) {
      lastError = err;
      await updateCallRow(callId, {
        status: "error",
        error: errorMessage(err),
        duration_ms: Date.now() - started,
        finished_at: new Date().toISOString(),
      });
      await logEvent(call.ctx, call.step, attempt < maxAttempts ? "warn" : "error",
        `Embed failed (attempt ${attempt}/${maxAttempts})`,
        { model: call.model, error: errorMessage(err) });
      if (attempt < maxAttempts) await sleep(2000 * attempt);
    }
  }
  throw lastError;
}

export async function refreshPendingCosts(userId: string) {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("book_music_ai_calls")
    .select("id, generation_id, model, input_tokens, output_tokens")
    .eq("user_id", userId)
    .eq("status", "success")
    .is("cost_usd", null)
    .limit(200);
  if (error) throw new Error(error.message);

  let updated = 0;
  for (const row of data ?? []) {
    const ok = row.generation_id ? await lookupGatewayCost(row.id, row.generation_id, 2) : false;
    if (!ok) await estimateCost(row.id, row.model, row.input_tokens ?? 0, row.output_tokens ?? 0);
    updated++;
  }
  return updated;
}
