import { createAdminClient } from "@/lib/supabase/admin";
import type { MusicIdentity } from "@/lib/ai/schemas";
import { composeLoopGlue } from "@/lib/audio/elevenlabs";
import { THEME_LOOP_GLUE_SECONDS, musicProvider } from "@/lib/audio";
import { generateTrack } from "@/lib/audio/generate";
import { selectedTheme } from "@/lib/audio/store";
import { logEvent } from "../context";
import type { StepFn } from "../types";

/**
 * Unused by the default audio pipeline. The glue pass replaced the full 45s
 * theme with a mid-slice sandwich; compose plans now ask the theme to loop itself.
 * Keep this step if we later opt in to a post-process loop.
 */
export const themeLoopStep: StepFn = async (ctx, { progress }) => {
  const admin = createAdminClient();
  const theme = await selectedTheme(ctx.bookId);
  if (!theme) throw new Error("Seçili ana tema yok; önce 'theme' adımı çalışmalı.");

  const songId =
    (theme.meta as { elevenlabsSongId?: string } | null)?.elevenlabsSongId ??
    null;
  if (!songId) {
    await logEvent(ctx, "theme_loop", "warn", "song_id yok; loop glue atlandı", { trackId: theme.id });
    await progress(1, "Loop atlandı (song_id yok)");
    return;
  }

  const { data: book } = await admin
    .from("book_music_books")
    .select("music_identity")
    .eq("id", ctx.bookId)
    .single();
  const identity = book?.music_identity as MusicIdentity | null;
  const styles = identity?.themePlan?.chunks?.[0]?.positiveStyles ?? [
    identity?.genre ?? "instrumental",
    ...(identity?.instrumentation ?? []).slice(0, 4),
    "reading underscore",
  ];
  const negatives = (identity?.themeNegativePrompt ?? "vocals, lyrics, drums, drops")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  await progress(0.2, "Seamless loop glue üretiliyor");
  const provider = musicProvider();

  try {
    const track = await generateTrack({
      maxAttempts: 2,
      ctx,
      step: "theme_loop",
      kind: "theme",
      scope: "book",
      prompt: `Loop glue over theme song ${songId}`,
      negativePrompt: identity?.themeNegativePrompt,
      provider: provider.provider,
      model: provider.model,
      operation: "generateMusic",
      durationSec: THEME_LOOP_GLUE_SECONDS + 20, // two motif slices ~20s + glue
      meta: { loopOf: theme.id, conditionedFromSongId: songId },
      path: (id) => `books/${ctx.userId}/${ctx.bookId}/theme-loop-${id}`,
      generate: () => composeLoopGlue({ songId, styles, negativeStyles: negatives }),
    });

    await admin
      .from("book_music_audio_tracks")
      .update({ selected: false })
      .eq("book_id", ctx.bookId)
      .eq("kind", "theme")
      .is("bed", null)
      .neq("id", track.id);
    await admin.from("book_music_audio_tracks").update({ selected: true }).eq("id", track.id);

    await logEvent(ctx, "theme_loop", "info", "Loop tema hazır", {
      trackId: track.id,
      fromSongId: songId,
      costUsd: track.costUsd,
    });
    await progress(1);
  } catch (err) {
    await logEvent(ctx, "theme_loop", "warn", "Loop glue başarısız; orijinal tema korunuyor", {
      trackId: theme.id,
      songId,
      error: err instanceof Error ? err.message : String(err),
    });
    await progress(1, "Loop atlandı (hata; orijinal tema)");
  }
};
