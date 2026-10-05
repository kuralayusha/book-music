import { createAdminClient } from "@/lib/supabase/admin";
import { asSceneInfo, OTHER_LOCATION } from "@/lib/ai/ambience";
import { majorLocationsOf } from "@/lib/ai/schemas";
import { logEvent } from "../context";
import { fetchScenes, getBook } from "../data";
import type { StepFn } from "../types";

/** Stores the profile's major locations and how much of the book each one takes. */
export const locationsStep: StepFn = async (ctx, { progress }) => {
  const admin = createAdminClient();
  const book = await getBook(ctx.bookId);
  const majors = majorLocationsOf(book.profile);
  const scenes = await fetchScenes(ctx.bookId);

  const totalParagraphs = scenes.reduce((n, s) => n + s.end_paragraph - s.start_paragraph + 1, 0) || 1;
  const usage = new Map<string, { sceneIds: string[]; paragraphs: number }>();
  for (const scene of scenes) {
    const slug = asSceneInfo(scene.analysis)?.location;
    if (!slug || slug === OTHER_LOCATION) continue;
    const u = usage.get(slug) ?? { sceneIds: [], paragraphs: 0 };
    u.sceneIds.push(scene.id);
    u.paragraphs += scene.end_paragraph - scene.start_paragraph + 1;
    usage.set(slug, u);
  }

  await admin.from("book_music_scenes").update({ location_id: null }).eq("book_id", ctx.bookId);
  await admin.from("book_music_locations").delete().eq("book_id", ctx.bookId);

  const fantastical = Boolean(book.profile?.world?.fantastical);
  const unique = [...new Map(majors.map((l) => [l.slug, l])).values()];
  if (unique.length) {
    const { data, error } = await admin
      .from("book_music_locations")
      .insert(
        unique.map((l) => ({
          book_id: ctx.bookId,
          user_id: ctx.userId,
          slug: l.slug,
          name: l.name,
          type: l.type,
          description: l.description,
          fantastical,
          scene_count: usage.get(l.slug)?.sceneIds.length ?? 0,
          paragraph_share: (usage.get(l.slug)?.paragraphs ?? 0) / totalParagraphs,
        })),
      )
      .select("id, slug");
    if (error) throw new Error(`location insert failed: ${error.message}`);

    for (const row of data as { id: string; slug: string }[]) {
      const sceneIds = usage.get(row.slug)?.sceneIds;
      if (!sceneIds?.length) continue;
      const { error: updError } = await admin.from("book_music_scenes").update({ location_id: row.id }).in("id", sceneIds);
      if (updError) throw new Error(`scene location update failed: ${updError.message}`);
    }
  }

  const otherScenes = scenes.length - [...usage.values()].reduce((n, u) => n + u.sceneIds.length, 0);
  await logEvent(ctx, "locations", "info", "Mekânlar kaydedildi", {
    majorLocations: unique.length,
    unusedMajorLocations: unique.filter((l) => !usage.has(l.slug)).map((l) => l.slug),
    otherScenes,
    scenes: scenes.length,
  });
  await progress(1);
};
