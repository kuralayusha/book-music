import { createAdminClient } from "@/lib/supabase/admin";
import type { CompositionPlanSchema, MusicIdentity } from "@/lib/ai/schemas";
import type { CompositionPlanInput } from "@/lib/audio/types";
import { musicProvider, THEME_DURATION_SECONDS } from "@/lib/audio";
import { generateTrack } from "@/lib/audio/generate";
import { logEvent } from "../context";
import type { StepFn } from "../types";

export function toCompositionPlanInput(plan: CompositionPlanSchema): CompositionPlanInput {
  return {
    chunks: plan.chunks.map((c) => ({
      text: c.text,
      durationMs: c.durationMs,
      positiveStyles: c.positiveStyles,
      negativeStyles: c.negativeStyles,
      contextAdherence: c.contextAdherence,
    })),
  };
}

export const themeStep: StepFn = async (ctx, { progress }) => {
  const admin = createAdminClient();
  const { data: book } = await admin
    .from("book_music_books")
    .select("music_identity")
    .eq("id", ctx.bookId)
    .single();
  const identity = book?.music_identity as MusicIdentity | null;
  if (!identity) throw new Error("Müzik kimliği yok; önce 'sound_identity' adımı çalışmalı.");
  if (!identity.themePlan?.chunks?.length) {
    throw new Error("themePlan yok; ses kimliğini agentic orkestra ile yeniden üret.");
  }

  const provider = musicProvider();
  const durationSec = THEME_DURATION_SECONDS;
  await progress(0.1, "ElevenLabs composition plan ile üretiliyor (1-2 dk)");

  const plan = toCompositionPlanInput(identity.themePlan);
  const track = await generateTrack({
    maxAttempts: 3,
    ctx,
    step: "theme",
    kind: "theme",
    scope: "book",
    prompt: identity.themePrompt,
    negativePrompt: identity.themeNegativePrompt,
    provider: provider.provider,
    model: provider.model,
    operation: "generateMusic",
    durationSec,
    path: (id) => `books/${ctx.userId}/${ctx.bookId}/theme-${id}`,
    meta: { compositionPlan: identity.themePlan },
    generate: async () =>
      provider.generateMusicFromPlan({
        plan,
        storeForInpainting: true,
      }),
  });

  await admin
    .from("book_music_audio_tracks")
    .update({ selected: false })
    .eq("book_id", ctx.bookId)
    .eq("kind", "theme")
    .is("bed", null)
    .neq("id", track.id);
  await admin.from("book_music_audio_tracks").update({ selected: true }).eq("id", track.id);

  await logEvent(ctx, "theme", "info", "Ana tema hazır", {
    trackId: track.id,
    costUsd: track.costUsd,
    songId: track.songId,
    model: provider.model,
  });
  await progress(1);
};
