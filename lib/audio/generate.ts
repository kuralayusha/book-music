import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { errorMessage } from "@/lib/ai/tracked";
import type { PipelineContext } from "@/lib/pipeline/context";
import { trackedGenerateAudio } from "./tracked";
import { fileExtension, uploadAudio } from "./store";
import { compressAudio } from "./encode";
import type { AudioResult } from "./types";

type TrackSpec = {
  ctx: PipelineContext;
  step: string;
  kind: "theme" | "ambience";
  scope: "book" | "global";
  bed?: string;
  prompt: string;
  negativePrompt?: string;
  provider: string;
  model: string;
  operation: "generateMusic" | "generateSfx";
  durationSec?: number;
  meta?: Record<string, unknown>;
  maxAttempts?: number;
  /** Storage path without extension, given the new track id. */
  path: (id: string) => string;
  generate: () => Promise<AudioResult>;
};

/** Opens an audio_tracks row, generates, uploads and marks it ready (or failed). */
export async function generateTrack(spec: TrackSpec) {
  const admin = createAdminClient();
  const { data: row, error } = await admin
    .from("book_music_audio_tracks")
    .insert({
      user_id: spec.ctx.userId,
      book_id: spec.scope === "global" ? null : spec.ctx.bookId,
      scope: spec.scope,
      kind: spec.kind,
      bed: spec.bed ?? null,
      prompt: spec.prompt,
      negative_prompt: spec.negativePrompt ?? null,
      provider: spec.provider,
      model: spec.model,
      meta: { ...spec.meta, runId: spec.ctx.runId, sourceBookId: spec.ctx.bookId, durationSec: spec.durationSec },
    })
    .select("id")
    .single();
  if (error) throw new Error(`track insert failed: ${error.message}`);
  const id = row.id as string;

  try {
    const result = await trackedGenerateAudio({
      ctx: spec.ctx,
      step: spec.step,
      model: spec.model,
      operation: spec.operation,
      prompt: spec.prompt,
      durationSec: spec.durationSec,
      maxAttempts: spec.maxAttempts,
      meta: { trackId: id, bed: spec.bed },
      generate: spec.generate,
    });
    const file = compressAudio(result.data, result.mimeType);
    const storagePath = `${spec.path(id)}.${fileExtension(file.mimeType)}`;
    await uploadAudio(storagePath, file.data, file.mimeType);
    const songId = result.songId ?? null;
    const prevMeta =
      (spec.meta as Record<string, unknown> | undefined) ??
      {};
    await admin
      .from("book_music_audio_tracks")
      .update({
        status: "ready",
        storage_path: storagePath,
        mime_type: file.mimeType,
        bytes: file.data.byteLength,
        request_id: result.requestId,
        cost_usd: result.costUsd,
        duration_ms: spec.durationSec ? spec.durationSec * 1000 : null,
        finished_at: new Date().toISOString(),
        meta: {
          ...prevMeta,
          runId: spec.ctx.runId,
          sourceBookId: spec.ctx.bookId,
          durationSec: spec.durationSec,
          ...(songId ? { elevenlabsSongId: songId } : {}),
        },
      })
      .eq("id", id);
    return { id, storagePath, costUsd: result.costUsd, songId };
  } catch (err) {
    await admin
      .from("book_music_audio_tracks")
      .update({ status: "failed", error: errorMessage(err), finished_at: new Date().toISOString() })
      .eq("id", id);
    throw err;
  }
}
