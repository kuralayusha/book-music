import { createAdminClient } from "@/lib/supabase/admin";
import { sanitizeLocationSounds, sanitizeMagicalAmbiencePrompt, SFX_PROMPT_BODY_MAX } from "@/lib/ai/ambience";
import { runMusicDirectorOrchestra } from "@/lib/ai/music-director/orchestra";
import { bookLocations, soundEligible } from "@/lib/audio/store";
import { getBookStats } from "@/lib/book-stats";
import { logEvent } from "../context";
import { getBook, updateBook } from "../data";
import type { StepFn } from "../types";

function samePrompts(a: string[] | null | undefined, b: string[] | null | undefined) {
  if (!a?.length && !b?.length) return true;
  if (!a || !b || a.length !== b.length) return false;
  return a.every((p, i) => p === b[i]);
}

/** World brief + composition plans + place SFX layers (fixed DAG, one critic). */
export const soundIdentityStep: StepFn = async (ctx, { progress }) => {
  const admin = createAdminClient();
  const book = await getBook(ctx.bookId);
  if (!book.profile) throw new Error("Kitap profili yok; önce metin işlemi tamamlanmalı.");
  const [stats, locations] = await Promise.all([getBookStats(admin, ctx.bookId), bookLocations(ctx.bookId)]);
  const eligible = soundEligible(locations);

  const pct = (share: number) => `${Math.round(share * 100)}%`;
  const { genre, era, world, tone, centralTheme, synopsis } = book.profile;

  await progress(0.05, "Müzik brifi yazılıyor");
  const identity = await runMusicDirectorOrchestra(
    ctx,
    {
      title: book.title,
      author: book.author,
      profileJson: JSON.stringify({ genre, era, world, tone, centralTheme, synopsis }),
      sceneCount: stats.sceneCount,
      bedsSummary: stats.beds.map((b) => b.key).join(", "),
      weatherSummary: stats.weather.map((w) => `${w.key} ${pct(w.share)}`).join(", "),
      locationsBlock: eligible.length
        ? eligible
            .map(
              (l) =>
                `- ${l.slug}: ${l.name} (${l.type ?? "place"}, ${pct(l.paragraph_share)} of the book) ${l.description ?? ""}`,
            )
            .join("\n")
        : "(none; return an empty list)",
      sfxPromptMax: SFX_PROMPT_BODY_MAX,
    },
    async (detail) => {
      await progress(0.2, detail);
    },
  );

  identity.magicalAmbiencePrompt = sanitizeMagicalAmbiencePrompt(identity.magicalAmbiencePrompt);
  identity.locationSounds = sanitizeLocationSounds(
    identity.locationSounds.map((s) => ({
      ...s,
      layers: s.layers.map((p) => p.trim().slice(0, SFX_PROMPT_BODY_MAX)),
    })),
  );

  const recipes = new Map(identity.locationSounds.map((s) => [s.slug, s.layers]));
  for (const loc of locations) {
    const next = eligible.includes(loc) ? recipes.get(loc.slug) ?? null : null;
    const prev = loc.sound_layers;
    if (samePrompts(next, prev)) continue;
    const { error } = await admin
      .from("book_music_locations")
      .update({ sound_layers: next, sound_prompt: null })
      .eq("id", loc.id);
    if (error) throw new Error(`location layers update failed: ${error.message}`);
  }

  if (identity.magicalAmbiencePrompt) {
    identity.magicalAmbiencePrompt = identity.magicalAmbiencePrompt.trim().slice(0, SFX_PROMPT_BODY_MAX);
  }

  await updateBook(ctx.bookId, { music_identity: identity });
  await logEvent(ctx, "sound_identity", "info", "Ses kimliği hazır", {
    genre: identity.genre,
    instrumentation: identity.instrumentation,
    tempoBpm: identity.tempoBpm,
    key: identity.key,
    themePlanChunks: identity.themePlan.chunks.length,
    emotionPlans: identity.emotionThemes.map((e) => e.emotion),
    locationLayers: eligible.map((l) => ({ slug: l.slug, layers: recipes.get(l.slug) ?? null })),
    missingLocationLayers: eligible.filter((l) => !recipes.get(l.slug)?.length).map((l) => l.slug),
  });
  await progress(1);
};
