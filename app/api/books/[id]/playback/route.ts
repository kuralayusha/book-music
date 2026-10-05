import { NextResponse } from "next/server";
import { requireUserFromRequest } from "@/lib/supabase/request";
import { asSceneInfo, sceneLayers, type BedKey } from "@/lib/ai/ambience";
import { dominantEmotion } from "@/lib/ai/emotions";
import {
  ambienceTracks,
  emotionThemeTracks,
  locationLayerMap,
  selectedTheme,
  signedAudioUrls,
  soundLocations,
  usedBeds,
} from "@/lib/audio/store";

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const auth = await requireUserFromRequest(request);
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data: book } = await auth.supabase
    .from("book_music_books")
    .select("id, title, status")
    .eq("id", id)
    .maybeSingle();
  if (!book) return NextResponse.json({ error: "Book not found" }, { status: 404 });
  if (book.status !== "ready") {
    return NextResponse.json({ error: "Book is not ready yet." }, { status: 409 });
  }

  const { data: scenes, error: scenesError } = await auth.supabase
    .from("book_music_scenes")
    .select("idx, start_paragraph, end_paragraph, analysis")
    .eq("book_id", id)
    .order("idx");
  if (scenesError) return NextResponse.json({ error: scenesError.message }, { status: 500 });

  const locations = await soundLocations(id);
  const layerMap = locationLayerMap(locations);
  const beds = await usedBeds(id, layerMap);

  const [theme, emotionThemes, bedTracks] = await Promise.all([
    selectedTheme(id),
    emotionThemeTracks(id),
    ambienceTracks(id, beds, locations),
  ]);

  const emotionEntries = [...emotionThemes.entries()].map(([emotion, track]) => ({
    emotion,
    trackId: track.id,
    path: track.storage_path,
  }));

  const bedEntries = [...bedTracks.entries()].map(([bed, track]) => ({
    bed,
    trackId: track.id,
    path: track.storage_path,
  }));

  const urls = await signedAudioUrls([
    theme?.storage_path,
    ...emotionEntries.map((e) => e.path),
    ...bedEntries.map((b) => b.path),
  ]);

  const urlFor = (path: string | null | undefined) => (path ? (urls.get(path) ?? null) : null);

  const scenePayload = (scenes ?? []).map((s) => {
    const info = asSceneInfo(s.analysis);
    const layers = sceneLayers(info, layerMap);
    const emotion = dominantEmotion(info?.emotions);
    return {
      idx: s.idx as number,
      startParagraph: s.start_paragraph as number,
      endParagraph: s.end_paragraph as number,
      emotion,
      beds: layers.beds as BedKey[],
      weather: layers.weather,
    };
  });

  return NextResponse.json({
    bookId: book.id,
    title: book.title,
    theme: theme
      ? { trackId: theme.id, url: urlFor(theme.storage_path) }
      : null,
    emotionThemes: emotionEntries.map((e) => ({
      emotion: e.emotion,
      trackId: e.trackId,
      url: urlFor(e.path),
    })),
    beds: bedEntries.map((b) => ({
      bed: b.bed,
      trackId: b.trackId,
      url: urlFor(b.path),
    })),
    scenes: scenePayload,
    expiresInSeconds: 3600,
  });
}
