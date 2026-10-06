import { createAdminClient } from "@/lib/supabase/admin";
import { AMBIENCE_SFX, isLocationBed, parseLocationBed, sfxPrompt, type SoundBed } from "@/lib/ai/ambience";
import type { MusicIdentity } from "@/lib/ai/schemas";
import { AMBIENCE_LOOP_SECONDS, sfxProvider } from "@/lib/audio";
import { generateTrack } from "@/lib/audio/generate";
import { ambienceTracks, locationLayerMap, soundLocations, usedBeds } from "@/lib/audio/store";
import { mapWithConcurrency } from "@/lib/utils/limit";
import { logEvent } from "../context";
import { checkDeadline, type StepFn } from "../types";

export const ambienceStep: StepFn = async (ctx, { progress, deadline }) => {
  const locations = await soundLocations(ctx.bookId);
  const layers = locationLayerMap(locations);
  const beds = await usedBeds(ctx.bookId, layers);
  const existing = await ambienceTracks(ctx.bookId, beds, locations);
  const missing = beds.filter((b) => {
    if (!existing.has(b)) return true;
    if (!ctx.force) return false;
    return isLocationBed(b) || b === "magical";
  });

  await logEvent(ctx, "ambience", "info", "Arka plan yatakları", {
    used: beds,
    reused: [...existing.keys()],
    toGenerate: missing,
    locationRecipes: [...locations.values()].map((l) => ({
      slug: l.slug,
      layers: l.layers.map((x) => x.prompt),
    })),
  });
  if (!missing.length) {
    await progress(1, beds.length ? `${beds.length} ses hazır` : "Arka plan sesi gerekmiyor");
    return;
  }

  const { data: book } = await createAdminClient()
    .from("book_music_books")
    .select("music_identity")
    .eq("id", ctx.bookId)
    .single();
  const identity = book?.music_identity as MusicIdentity | null;

  const promptByBed = new Map<string, string>();
  for (const loc of locations.values()) {
    for (const layer of loc.layers) promptByBed.set(layer.bed, layer.prompt);
  }

  const provider = sfxProvider();
  const bookDir = `books/${ctx.userId}/${ctx.bookId}`;
  let done = beds.length - missing.length;
  await mapWithConcurrency(missing, 3, async (bed) => {
    checkDeadline(deadline);
    let prompt: string;
    let shared = false;
    let meta: Record<string, unknown> | undefined;
    let file: string;

    if (isLocationBed(bed)) {
      const parsed = parseLocationBed(bed);
      const soundPrompt = promptByBed.get(bed);
      if (!soundPrompt || !parsed) throw new Error(`Eksik mekân katmanı promptu: ${bed}`);
      prompt = sfxPrompt(soundPrompt);
      meta = { soundPrompt, location: parsed.slug, layerIndex: parsed.index };
      file = `${bookDir}/ambience-${bed.replace(/:/g, "-")}`;
    } else {
      const entry = AMBIENCE_SFX[bed as SoundBed];
      shared = entry.shared;
      const base = bed === "magical" ? identity?.magicalAmbiencePrompt ?? entry.prompt : entry.prompt;
      prompt = sfxPrompt(base);
      file = shared ? `library/ambience/${bed}` : `${bookDir}/ambience-${bed}`;
    }

    await generateTrack({
      ctx,
      step: "ambience",
      kind: "ambience",
      scope: shared ? "global" : "book",
      bed,
      prompt,
      meta,
      provider: provider.provider,
      model: provider.model,
      operation: "generateSfx",
      durationSec: AMBIENCE_LOOP_SECONDS,
      path: (id) => `${file}-${id}`,
      generate: () => provider.generateSfx({ prompt, durationSec: AMBIENCE_LOOP_SECONDS, loop: true }),
    });
    await progress(++done / beds.length, `${done}/${beds.length} ses hazır`);
  });
};
