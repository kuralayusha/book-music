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
import { withThemeConditioning } from "@/lib/audio/elevenlabs";
import { musicProvider, THEME_DURATION_SECONDS } from "@/lib/audio";
import { generateTrack } from "@/lib/audio/generate";
import { emotionThemeTracks, selectedTheme } from "@/lib/audio/store";
import { mapWithConcurrency } from "@/lib/utils/limit";
import { logEvent } from "../context";
import { checkDeadline, type StepFn } from "../types";
import { toCompositionPlanInput } from "./theme";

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
        `Ses kimliğinde ${key} duygu teması eksik. 'Mekân katmanlarını yeniden tasarla' veya ses kimliğini yenile.`,
      );
    }
    if (!byEmotion.get(key)!.plan?.chunks?.length) {
      throw new Error(`Ses kimliğinde ${key} için composition plan eksik; orkestrayı yeniden çalıştır.`);
    }
  }

  const theme = await selectedTheme(ctx.bookId);
  const themeSongId = (theme?.meta as { elevenlabsSongId?: string } | null)?.elevenlabsSongId ?? null;
  if (!themeSongId) {
    await logEvent(ctx, "emotion_themes", "warn", "Ana tema song_id yok; duygu planları koşulsuz üretilecek", {
      themeId: theme?.id ?? null,
    });
  }

  const existing = await emotionThemeTracks(ctx.bookId);
  const missing = EMOTION_THEME_KEYS.filter((e) => {
    const track = existing.get(e);
    const want = byEmotion.get(e)!;
    const wantPrompt = emotionGenerationPrompt(want.prompt, e);
    return !track || track.prompt !== wantPrompt;
  });

  await logEvent(ctx, "emotion_themes", "info", "Duygu temaları", {
    ready: EMOTION_THEME_KEYS.filter((e) => !missing.includes(e)),
    toGenerate: missing,
    conditionedFrom: themeSongId,
  });

  if (!missing.length) {
    await progress(1, `${THEME_COUNT} duygu teması hazır`);
    return;
  }

  const provider = musicProvider();
  const durationSec = THEME_DURATION_SECONDS;
  let done = THEME_COUNT - missing.length;

  await mapWithConcurrency(missing, 2, async (emotion: EmotionThemeKey) => {
    checkDeadline(deadline);
    const spec = byEmotion.get(emotion)!;
    const prompt = emotionGenerationPrompt(spec.prompt, emotion);
    const negativePrompt = emotionGenerationNegative(
      spec.negativePrompt || identity.themeNegativePrompt,
      emotion,
    );
    await progress(done / THEME_COUNT, `${EMOTION_LABELS[emotion]} üretiliyor (ElevenLabs)`);

    const basePlan = toCompositionPlanInput(spec.plan);
    const strength =
      emotion === "fear" || emotion === "excitement_dark" ? ("medium" as const) : ("high" as const);
    const plan = themeSongId ? withThemeConditioning(basePlan, themeSongId, strength) : basePlan;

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
      meta: {
        emotion,
        emotionLabel: EMOTION_LABELS[emotion],
        conditionedFromSongId: themeSongId,
        compositionPlan: spec.plan,
      },
      path: (id) => `books/${ctx.userId}/${ctx.bookId}/theme-${emotion}-${id}`,
      generate: () =>
        provider.generateMusicFromPlan({
          plan,
          storeForInpainting: true,
        }),
    });
    done++;
    await progress(done / THEME_COUNT, `${done}/${THEME_COUNT} duygu teması`);
  });

  await logEvent(ctx, "emotion_themes", "info", "Duygu temaları hazır", {
    model: provider.model,
    generated: missing,
    conditionedFrom: themeSongId,
  });
  await progress(1);
};
