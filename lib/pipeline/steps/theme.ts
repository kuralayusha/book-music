import { createAdminClient } from "@/lib/supabase/admin";
import type { MusicIdentity } from "@/lib/ai/schemas";
import { musicProvider, THEME_DURATION_SECONDS } from "@/lib/audio";
import { generateTrack } from "@/lib/audio/generate";
import { logEvent } from "../context";
import type { StepFn } from "../types";

export const themeStep: StepFn = async (ctx, { progress }) => {
  const admin = createAdminClient();
  const { data: book } = await admin
    .from("book_music_books")
    .select("music_identity")
    .eq("id", ctx.bookId)
    .single();
  const identity = book?.music_identity as MusicIdentity | null;
  if (!identity) throw new Error("Müzik kimliği yok; önce 'sound_identity' adımı çalışmalı.");

  const backend = ctx.providers?.music ?? "fal";
  const provider = musicProvider(backend);
  const durationSec = THEME_DURATION_SECONDS[backend];
  await progress(0.1, backend === "elevenlabs" ? "ElevenLabs ile üretiliyor (1-2 dk)" : "Lyria ile üretiliyor (1-2 dk)");

  // Lyria's content checker is non-deterministic and sometimes flags harmless
  // narrative imagery; after a flag, fall back to a purely musical description.
  const plainPrompt = `Instrumental only. A calm ${identity.genre} instrumental at ${identity.tempoBpm} BPM in ${identity.key}, featuring ${identity.instrumentation.join(", ")}. Soft dynamics, gentle intro, a recurring main motif, subtle development and a return to the opening so it loops naturally. Background music for reading. No drums, no drop, no vocals.`;
  let flagged = false;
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
    generate: async () => {
      const prompt = backend === "fal" && flagged ? plainPrompt : identity.themePrompt;
      if (flagged) await logEvent(ctx, "theme", "warn", "İçerik filtresi nedeniyle sade prompt deneniyor", { prompt });
      try {
        return await provider.generateMusic({ prompt, negativePrompt: identity.themeNegativePrompt });
      } catch (err) {
        if (backend === "fal" && err instanceof Error && err.message.includes("content checker")) flagged = true;
        throw err;
      }
    },
  });

  await admin
    .from("book_music_audio_tracks")
    .update({ selected: false })
    .eq("book_id", ctx.bookId)
    .eq("kind", "theme")
    .neq("id", track.id);
  await admin.from("book_music_audio_tracks").update({ selected: true }).eq("id", track.id);

  await logEvent(ctx, "theme", "info", "Ana tema hazır", {
    trackId: track.id,
    costUsd: track.costUsd,
    backend,
    model: provider.model,
  });
  await progress(1);
};
