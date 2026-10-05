import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getBookStats } from "@/lib/book-stats";
import { ambienceLabel, asSceneInfo, sceneLayers, WEATHER_LABELS, type BedKey } from "@/lib/ai/ambience";
import { dominantEmotion, EMOTION_LABELS, EMOTION_SCORE_KEYS, EMOTION_SCORE_LABELS } from "@/lib/ai/emotions";
import {
  ambienceTracks,
  emotionThemeTracks,
  layerLabelMap,
  locationLayerMap,
  selectedTheme,
  signedAudioUrls,
  soundLocations,
} from "@/lib/audio/store";
import { SceneAudio } from "@/components/reader/AudioProvider";
import { SoundFilter } from "@/components/reader/SoundFilter";
import { BookInfoPanel, locationColors } from "@/components/book/BookInfoPanel";
import { displayParagraph } from "@/lib/format";
import { SaveProgress } from "./SaveProgress";
import { SceneKeyboardNav, SceneSelect } from "./SceneNav";

export default async function ReadPage({ params, searchParams }: PageProps<"/books/[id]/read">) {
  const { id } = await params;
  const { scene: sceneParam } = await searchParams;
  const supabase = await createClient();

  const [{ data: book }, { data: progress }, stats] = await Promise.all([
    supabase.from("book_music_books").select("id, title, author").eq("id", id).maybeSingle(),
    supabase.from("book_music_reading_progress").select("scene_idx").eq("book_id", id).maybeSingle(),
    getBookStats(supabase, id),
  ]);
  if (!book) notFound();

  const total = stats.sceneCount;
  if (!total) {
    return (
      <p className="card text-sm text-zinc-500">
        Bu kitap henüz sahnelere bölünmedi. <Link className="underline" href={`/books/${id}`}>İşlem durumuna bak</Link>
      </p>
    );
  }

  const requested = typeof sceneParam === "string" ? Number.parseInt(sceneParam, 10) : NaN;
  const sceneIdx = Math.min(total - 1, Math.max(0, Number.isNaN(requested) ? progress?.scene_idx ?? 0 : requested));

  const { data: scene } = await supabase
    .from("book_music_scenes")
    .select("idx, start_paragraph, end_paragraph, analysis")
    .eq("book_id", id)
    .eq("idx", sceneIdx)
    .single();
  if (!scene) notFound();

  const { data: paragraphs } = await supabase
    .from("book_music_paragraphs")
    .select("idx, text, is_heading")
    .eq("book_id", id)
    .gte("idx", scene.start_paragraph)
    .lte("idx", scene.end_paragraph)
    .order("idx");

  const a = asSceneInfo(scene.analysis);
  const locations = await soundLocations(id);
  const layerMap = locationLayerMap(locations);
  const next = stats.scenes[sceneIdx + 1];
  const current = sceneLayers(a, layerMap);
  const upcoming = sceneLayers(next?.info ?? null, layerMap);
  const bedsNeeded = [
    ...new Set<BedKey>([
      ...current.beds,
      ...(current.weather ? [current.weather] : []),
      ...upcoming.beds,
      ...(upcoming.weather ? [upcoming.weather] : []),
    ]),
  ];
  const labels = layerLabelMap(locations);

  const [theme, emotionThemes, bedTracks] = await Promise.all([
    selectedTheme(id),
    emotionThemeTracks(id),
    ambienceTracks(id, bedsNeeded, locations),
  ]);
  const track = (bed: BedKey | null) => (bed ? bedTracks.get(bed) : undefined);
  const sceneEmotion = dominantEmotion(a?.emotions);
  const nextEmotion = dominantEmotion(next?.info?.emotions);
  const emotionTrack = (emotion: ReturnType<typeof dominantEmotion>) => (emotion ? emotionThemes.get(emotion) : undefined);
  const musicTrack = emotionTrack(sceneEmotion) ?? theme;
  const nextMusicTrack = emotionTrack(nextEmotion) ?? theme;
  const urls = await signedAudioUrls([
    theme?.storage_path,
    ...[...emotionThemes.values()].map((t) => t.storage_path),
    ...bedsNeeded.map((b) => track(b)?.storage_path),
  ]);
  const ref = (t: { id: string; storage_path: string | null } | null | undefined) => {
    const url = t?.storage_path ? urls.get(t.storage_path) : undefined;
    return t && url ? { key: t.id, url } : null;
  };
  const labeled = (bed: BedKey | null) => {
    const r = ref(track(bed));
    return r && bed ? { ...r, label: ambienceLabel(bed, labels) } : null;
  };
  const labeledBeds = current.beds.map((b) => labeled(b)).filter((b): b is NonNullable<typeof b> => !!b);
  const nextBeds = upcoming.beds.map((b) => ref(track(b))).filter((b): b is NonNullable<typeof b> => !!b);
  const musicLabel = sceneEmotion ? `Müzik: ${EMOTION_LABELS[sceneEmotion]}` : theme ? "Müzik: ana tema" : null;
  const musicRef = ref(musicTrack);
  const nextMusicRef = ref(nextMusicTrack);
  const weatherRef = labeled(current.weather);

  const locationName = stats.scenes[sceneIdx]?.locationName ?? a?.locationName;
  const options = stats.scenes.map((s) => ({
    idx: s.idx,
    label: `${s.idx + 1}. ${s.locationName ?? "Sahne"}${s.weather && s.weather !== "none" ? ` · ${WEATHER_LABELS[s.weather]}` : ""}`,
  }));
  const color = locationColors(stats);
  const filterScenes = stats.scenes.map((s) => ({
    idx: s.idx,
    label: `${s.idx + 1}. ${s.locationName ?? "Sahne"}${s.weather && s.weather !== "none" ? ` · ${WEATHER_LABELS[s.weather]}` : ""}`,
    emotion: s.emotion,
    beds: s.beds,
    weather: s.weather,
  }));

  const nav = (
    <div className="flex items-center justify-between gap-2 text-sm">
      {sceneIdx > 0 ? (
        <Link className="btn-secondary" href={`/books/${id}/read?scene=${sceneIdx - 1}`}>← Önceki</Link>
      ) : <span className="w-20" />}
      <span className="text-xs text-zinc-500">Sahne {sceneIdx + 1} / {total}</span>
      {sceneIdx < total - 1 ? (
        <Link className="btn-secondary" href={`/books/${id}/read?scene=${sceneIdx + 1}`}>Sonraki →</Link>
      ) : <span className="w-20" />}
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      <SaveProgress bookId={id} sceneIdx={sceneIdx} />
      <SceneAudio
        music={musicRef ? { ...musicRef, label: sceneEmotion ? EMOTION_LABELS[sceneEmotion] : "Ana tema" } : null}
        nextMusic={nextMusicRef}
        beds={labeledBeds}
        nextBeds={nextBeds}
        weather={weatherRef}
        nextWeather={ref(track(upcoming.weather))}
      />
      <SceneKeyboardNav bookId={id} sceneIdx={sceneIdx} total={total} />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <Link href="/books" className="text-xs text-zinc-500 hover:underline">← Kütüphane</Link>
          <h1 className="text-lg font-semibold">{book.title}</h1>
          {book.author && <p className="text-xs text-zinc-500">{book.author}</p>}
        </div>
        <SceneSelect bookId={id} sceneIdx={sceneIdx} options={options} />
      </div>

      <div className="h-1 overflow-hidden rounded bg-zinc-200">
        <div className="h-full bg-zinc-800" style={{ width: `${((sceneIdx + 1) / total) * 100}%` }} />
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-4">
          <div className="sticky top-0 z-10 flex items-start gap-3 rounded-md border border-zinc-200 bg-white/95 px-3 py-2 text-sm backdrop-blur">
            <span className={`mt-1 h-3 w-3 shrink-0 rounded-full ${color(a?.location ?? null)}`} />
            {a ? (
              <div>
                <span className="font-medium">{locationName}</span>
                <span className="text-zinc-500">
                  {" · "}{a.indoor ? "iç mekân" : "dış mekân"}
                  {a.weather !== "none" && ` · ${WEATHER_LABELS[a.weather]}`}
                </span>
                {(musicLabel || current.beds.length || current.weather) && (
                  <div className="text-xs text-zinc-400">
                    {[
                      musicLabel,
                      current.beds.length ? `Mekân: ${current.beds.map((b) => ambienceLabel(b, labels)).join(" + ")}` : null,
                      current.weather ? `Hava: ${ambienceLabel(current.weather)}` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                )}
                {a.emotions && (
                  <div className="mt-1 text-xs text-zinc-400">
                    Duygu: {EMOTION_SCORE_KEYS.map((k) => `${EMOTION_SCORE_LABELS[k]} ${a.emotions![k]}`).join(" · ")}
                    {sceneEmotion && ` → ${EMOTION_LABELS[sceneEmotion]}`}
                  </div>
                )}
                {a.summary && <div className="mt-1 text-xs text-zinc-600">{a.summary}</div>}
              </div>
            ) : (
              <span className="text-zinc-400">Bu sahnenin mekân bilgisi yok; kitabı baştan işle.</span>
            )}
          </div>

          {nav}

          <article className="card flex flex-col gap-4 px-6 py-6 font-serif text-lg leading-relaxed">
            {(paragraphs ?? []).map((p) =>
              p.is_heading ? (
                <h2 key={p.idx} className="whitespace-pre-line pt-4 text-center font-sans text-xl font-semibold">{p.text}</h2>
              ) : (
                <p key={p.idx} className="whitespace-pre-line">{displayParagraph(p.text)}</p>
              ),
            )}
          </article>

          {nav}
          <p className="text-center text-xs text-zinc-400">Klavyede ← → ile sahneler arasında geçebilirsin.</p>
        </div>

        <aside className="card flex h-fit flex-col gap-5 lg:sticky lg:top-4">
          <SoundFilter bookId={id} currentScene={sceneIdx} scenes={filterScenes} bedLabels={labels} />
          <BookInfoPanel bookId={id} stats={stats} currentScene={sceneIdx} />
        </aside>
      </div>
    </div>
  );
}
