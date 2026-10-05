import { createAdminClient } from "@/lib/supabase/admin";
import { models, thinking } from "@/lib/ai/models";
import { SOUND_IDENTITY_SYSTEM } from "@/lib/ai/prompts";
import { MusicIdentity } from "@/lib/ai/schemas";
import { AMBIENCE_BEDS, SFX_PROMPT_BODY_MAX, WEATHER_LABELS } from "@/lib/ai/ambience";
import { trackedGenerateObject } from "@/lib/ai/tracked";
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

/** One director call: theme + emotion variants + AI ambient layer prompts per main place. */
export const soundIdentityStep: StepFn = async (ctx, { progress }) => {
  const admin = createAdminClient();
  const book = await getBook(ctx.bookId);
  if (!book.profile) throw new Error("Kitap profili yok; önce metin işlemi tamamlanmalı.");
  const [stats, locations] = await Promise.all([getBookStats(admin, ctx.bookId), bookLocations(ctx.bookId)]);
  const eligible = soundEligible(locations);

  const pct = (share: number) => `${Math.round(share * 100)}%`;
  const { genre, era, world, tone, centralTheme, synopsis } = book.profile;
  const prompt = [
    `Title: ${book.title}${book.author ? ` by ${book.author}` : ""}`,
    `BOOK PROFILE:\n${JSON.stringify({ genre, era, world, tone, centralTheme, synopsis })}`,
    `SCENES: ${stats.sceneCount}`,
    `SCENE FALLBACK CATALOG BEDS (for non-major places only): ${stats.beds.map((b) => b.key).join(", ") || "none"}`,
    `WEATHER HEARD: ${stats.weather.map((w) => `${w.key} ${pct(w.share)}`).join(", ") || "none"}`,
    `LOCATIONS NEEDING AI AMBIENT LAYERS:\n${
      eligible.length
        ? eligible
            .map(
              (l) =>
                `- ${l.slug}: ${l.name} (${l.type ?? "place"}, ${pct(l.paragraph_share)} of the book) ${l.description ?? ""}`,
            )
            .join("\n")
        : "(none; return an empty list)"
    }`,
    `For each location invent 1–3 short English continuous SFX prompts (under ${SFX_PROMPT_BODY_MAX} chars each) from THIS book's world. Do not use catalog key names.`,
  ].join("\n\n");

  const identity = await trackedGenerateObject({
    ctx,
    step: "sound_identity",
    model: models.musicDirector,
    schema: MusicIdentity,
    system: SOUND_IDENTITY_SYSTEM,
    thinking: thinking.soundIdentity,
    prompt,
    meta: { kind: "sound_identity", locations: eligible.length },
  });

  const recipes = new Map(
    identity.locationSounds.map((s) => [
      s.slug,
      s.layers.map((p) => p.trim().slice(0, SFX_PROMPT_BODY_MAX)).filter((p) => p.length >= 8),
    ]),
  );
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

  // Cap magical prompt stored on the book for SFX providers.
  if (identity.magicalAmbiencePrompt) {
    identity.magicalAmbiencePrompt = identity.magicalAmbiencePrompt.trim().slice(0, SFX_PROMPT_BODY_MAX);
  }

  await updateBook(ctx.bookId, { music_identity: identity });
  await logEvent(ctx, "sound_identity", "info", "Ses kimliği hazır", {
    genre: identity.genre,
    instrumentation: identity.instrumentation,
    tempoBpm: identity.tempoBpm,
    key: identity.key,
    locationLayers: eligible.map((l) => ({ slug: l.slug, layers: recipes.get(l.slug) ?? null })),
    missingLocationLayers: eligible.filter((l) => !recipes.get(l.slug)?.length).map((l) => l.slug),
    catalogBeds: stats.beds.map((b) => AMBIENCE_BEDS[b.key as keyof typeof AMBIENCE_BEDS]?.label ?? b.key),
    weather: stats.weather.map((w) => WEATHER_LABELS[w.key]),
  });
  await progress(1);
};
