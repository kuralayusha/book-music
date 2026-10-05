import { createAdminClient } from "@/lib/supabase/admin";
import type { MusicIdentity } from "@/lib/ai/schemas";
import {
  EMOTION_THEME_KEYS,
  emotionBed,
  emotionGenerationNegative,
  emotionGenerationPrompt,
  EMOTION_LABELS,
  type EmotionThemeKey,
} from "@/lib/ai/emotions";
import { musicProvider, THEME_DURATION_SECONDS } from "@/lib/audio";
import { generateTrack } from "@/lib/audio/generate";
import { emotionThemeTracks } from "@/lib/audio/store";
import { mapWithConcurrency } from "@/lib/utils/limit";
import { logEvent } from "../context";
import { checkDeadline, type StepFn } from "../types";

const THEME_COUNT = EMOTION_THEME_KEYS.length;

export const emotionThemesStep: StepFn = async (ctx, { progress, deadline }) => {
  const admin = createAdminClient();
  const { data: book } = await admin
    .from("book_music_books")
    .select("music_identity")
    .eq("id", ctx.bookId)
    .single();
  const identity = book?.music_identity as MusicIdentity | null;
  if (!identity?.emotionThemes?.length) {
    throw new Error("Duygu temaları yok; önce 'sound_identity' adımı çalışmalı (yeniden işle).");
  }

  const byEmotion = new Map(identity.emotionThemes.map((t) => [t.emotion, t]));
  for (const key of EMOTION_THEME_KEYS) {
    if (!byEmotion.has(key)) {
      throw new Error(
        `Ses kimliğinde ${key} duygu teması eksik (eski 4'lü set olabilir). 'Mekân katmanlarını yeniden tasarla' veya duygu temalarını yeniden üretmeden önce ses kimliğini yenile.`,
      );
    }
  }

  const existing = await emotionThemeTracks(ctx.bookId);
  const missing = EMOTION_THEME_KEYS.filter((e) => {
    const track = existing.get(e);
    const want = byEmotion.get(e)!;
    // Include directive fingerprint so regenerating after emotion-brief changes replaces stale tracks.
    const wantPrompt = emotionGenerationPrompt(want.prompt, e);
    return !track || track.prompt !== wantPrompt;
  });

  await logEvent(ctx, "emotion_themes", "info", "Duygu temaları", {
    ready: EMOTION_THEME_KEYS.filter((e) => !missing.includes(e)),
    toGenerate: missing,
  });

  if (!missing.length) {
    await progress(1, `${THEME_COUNT} duygu teması hazır`);
    return;
  }

  const backend = ctx.providers?.emotionMusic ?? ctx.providers?.music ?? "fal";
  const provider = musicProvider(backend);
  const durationSec = THEME_DURATION_SECONDS[backend];
  let done = THEME_COUNT - missing.length;

  await mapWithConcurrency(missing, 2, async (emotion: EmotionThemeKey) => {
    checkDeadline(deadline);
    const spec = byEmotion.get(emotion)!;
    const prompt = emotionGenerationPrompt(spec.prompt, emotion);
    const negativePrompt = emotionGenerationNegative(
      spec.negativePrompt || identity.themeNegativePrompt,
      emotion,
    );
    await progress(done / THEME_COUNT, `${EMOTION_LABELS[emotion]} üretiliyor (${backend})`);

    // Lyria content checker can flag narrative imagery; fall back to a purely musical brief.
    const plainPrompt = emotionGenerationPrompt(
      `Instrumental only. A calm ${identity.genre} instrumental at ${identity.tempoBpm} BPM in ${identity.key}, featuring ${identity.instrumentation.join(", ")}, leitmotif: ${identity.leitmotif}. Soft dynamics, loopable reading underscore. No drums, no drop, no vocals.`,
      emotion,
    );
    let flagged = false;

    await generateTrack({
      maxAttempts: 3,
      ctx,
      step: "emotion_themes",
      kind: "theme",
      scope: "book",
      bed: emotionBed(emotion),
      prompt,
      negativePrompt,
      provider: provider.provider,
      model: provider.model,
      operation: "generateMusic",
      durationSec,
      meta: { emotion, emotionLabel: EMOTION_LABELS[emotion] },
      path: (id) => `books/${ctx.userId}/${ctx.bookId}/theme-${emotion}-${id}`,
      generate: async () => {
        const usePrompt = backend === "fal" && flagged ? plainPrompt : prompt;
        if (flagged) {
          await logEvent(ctx, "emotion_themes", "warn", "İçerik filtresi nedeniyle sade duygu promptu", {
            emotion,
            prompt: usePrompt,
          });
        }
        try {
          return await provider.generateMusic({ prompt: usePrompt, negativePrompt });
        } catch (err) {
          if (backend === "fal" && err instanceof Error && err.message.includes("content checker")) flagged = true;
          throw err;
        }
      },
    });
    done++;
    await progress(done / THEME_COUNT, `${done}/${THEME_COUNT} duygu teması`);
  });

  await logEvent(ctx, "emotion_themes", "info", "Duygu temaları hazır", {
    backend,
    model: provider.model,
    generated: missing,
  });
  await progress(1);
};
