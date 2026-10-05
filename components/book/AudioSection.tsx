import "server-only";
import { LiveProgress } from "@/components/LiveProgress";
import { estimateRemainingMs } from "@/lib/pipeline/eta";
import { AudioButtons, type AudioScope } from "@/components/AudioButtons";
import { StatusBadge } from "@/components/StatusBadge";
import { StepList, type StepRow } from "@/components/book/StepList";
import { createAdminClient } from "@/lib/supabase/admin";
import { PIPELINES } from "@/lib/pipeline/types";
import { ambienceLabel, isLocationBed, WEATHER_KEYS } from "@/lib/ai/ambience";
import { layerLabelMap } from "@/lib/audio/store";
import { EMOTION_THEME_KEYS, EMOTION_LABELS } from "@/lib/ai/emotions";
import type { MusicIdentity } from "@/lib/ai/schemas";
import { estimateAudio } from "@/lib/audio/estimate";
import { signedAudioUrls, type AudioStatus } from "@/lib/audio/store";
import { formatDate, formatEta, formatUsd } from "@/lib/format";

function hasFullEmotionIdentity(identity: MusicIdentity | null) {
  if (!identity?.emotionThemes?.length) return false;
  const set = new Set(identity.emotionThemes.map((e) => e.emotion));
  return EMOTION_THEME_KEYS.every((k) => set.has(k));
}

type Props = {
  bookId: string;
  book: { userId: string; charCount: number | null };
  bookReady: boolean;
  textRunning: boolean;
  identity: MusicIdentity | null;
  audio: AudioStatus;
  audioCostUsd: number;
};

const WEATHER = new Set<string>(WEATHER_KEYS);

/** Caller must have verified that the user owns the book. */
export async function AudioSection({ bookId, book, bookReady, textRunning, identity, audio, audioCostUsd }: Props) {
  const admin = createAdminClient();
  const { data: run } = await admin
    .from("book_music_pipeline_runs")
    .select("id, status, started_at, finished_at, error")
    .eq("book_id", bookId)
    .eq("kind", "audio")
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const emotionPaths = EMOTION_THEME_KEYS.map((e) => audio.emotionThemes.get(e)?.storage_path);
  const [{ data: steps }, urls] = await Promise.all([
    run
      ? admin.from("book_music_pipeline_steps").select("step, status, progress, detail, started_at, finished_at, error").eq("run_id", run.id)
      : Promise.resolve({ data: [] }),
    signedAudioUrls([audio.theme?.storage_path, ...emotionPaths, ...[...audio.tracks.values()].map((t) => t.storage_path)]),
  ]);

  const bedHint = await estimateAudio(bookId, { only: ["ambience"] });
  const bedLine = bedHint.usedBeds.length
    ? `Arka plan: ${bedHint.usedBeds.length} ses (${bedHint.locationBeds} mekân katmanı; ${bedHint.reusedBeds.length} hazır, ${bedHint.newBeds.length} yeni).`
    : "Bu kitapta arka plan sesi gerektiren sahne yok.";

  const running = run?.status === "running";
  const eta = running ? await estimateRemainingMs(admin, book, "audio", (steps ?? []) as StepRow[]) : null;
  const theme = audio.theme;
  const themeUrl = theme?.storage_path ? urls.get(theme.storage_path) : undefined;
  const hasEmotionIdentity = hasFullEmotionIdentity(identity);
  const locationRecipes = [...audio.locations.values()];
  const labels = layerLabelMap(audio.locations);
  const missingEmotions = audio.missingEmotions.length;

  const scopes: AudioScope[] = theme
    ? [
        ...(audio.missingBeds.length
          ? [
              {
                only: "ambience",
                label: "Eksik arka plan seslerini üret",
                detail: bedLine,
                needsTheme: false,
                needsEmotionThemes: false,
                needsAmbience: true,
              },
            ]
          : []),
        ...(missingEmotions || hasEmotionIdentity
          ? [
              {
                only: "emotion_themes" as string | null,
                label: missingEmotions ? "Eksik duygu temalarını üret" : "Duygu temalarını yeniden üret",
                detail: "Aynı leitmotifin mutluluk, üzüntü, heyecan (+/−) ve korku varyantları (45 sn).",
                needsTheme: false,
                needsEmotionThemes: true,
                needsAmbience: false,
              },
            ]
          : [
              {
                only: "sound_identity,emotion_themes",
                label: "Duygu temalarını tasarla ve üret",
                detail: "Ses orkestrası 5'li duygu setini yazar; ardından ElevenLabs conditioned varyantlar üretilir.",
                needsTheme: false,
                needsEmotionThemes: true,
                needsAmbience: false,
              },
            ]),
        {
          only: "theme,theme_loop",
          label: "Ana temayı yeniden üret",
          detail: "Composition plan + seamless loop glue; duygu varyantlarına dokunulmaz.",
          needsTheme: true,
          needsEmotionThemes: false,
          needsAmbience: false,
        },
        {
          only: "sound_identity,ambience",
          label: "Mekân katmanlarını yeniden tasarla",
          detail: `Orkestra her ana mekân için kitaba özel kısa ortam prompt’ları yazar (tema yeniden üretilmez). ${bedLine}`,
          needsTheme: false,
          needsEmotionThemes: false,
          needsAmbience: true,
        },
        {
          only: null,
          label: "Hepsini baştan üret",
          detail: `Orkestra, ana tema, loop, duygu temaları ve arka plan. ${bedLine}`,
          needsTheme: true,
          needsEmotionThemes: true,
          needsAmbience: true,
        },
      ]
    : [
        {
          only: null,
          label: "Müzik ve sesleri üret",
          detail: `Orkestra + ana tema + loop + 5 duygu teması + arka plan. ${bedLine}`,
          needsTheme: true,
          needsEmotionThemes: true,
          needsAmbience: true,
        },
      ];

  return (
    <section className="card flex flex-col gap-4">
      <LiveProgress
        bookId={bookId}
        active={running}
        status={run?.status}
        messages={{ done: "Müzik ve sesler hazır.", failed: "Ses üretimi durdu; ayrıntılar adım listesinde." }}
      />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-medium">Ses</h2>
          {run && (
            <p className="text-xs text-zinc-500">
              Son ses işlemi: {formatDate(run.started_at)} · <StatusBadge status={run.status} />
              {eta !== null && <span className="text-blue-700"> · {formatEta(eta)}</span>}
              {run.error && <span className="text-red-700"> · {run.error}</span>}
            </p>
          )}
          <p className="text-xs text-zinc-500">Ses maliyeti: {formatUsd(audioCostUsd)}</p>
        </div>
        {bookReady ? (
          <AudioButtons bookId={bookId} scopes={scopes} hasTheme={!!theme} disabled={running || textRunning} />
        ) : (
          <span className="text-sm text-zinc-500">Ses üretimi için önce metin işlemi tamamlanmalı.</span>
        )}
      </div>

      {run && <StepList order={PIPELINES.audio} steps={(steps ?? []) as StepRow[]} />}

      {identity && (
        <dl className="grid grid-cols-[10rem_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-zinc-500">Tür</dt><dd>{identity.genre}</dd>
          <dt className="text-zinc-500">Çalgılar</dt><dd>{identity.instrumentation.join(", ")}</dd>
          <dt className="text-zinc-500">Tempo / ton</dt><dd>{identity.tempoBpm} BPM · {identity.key}</dd>
          <dt className="text-zinc-500">Ana motif</dt><dd>{identity.leitmotif}</dd>
          {!!identity.avoid.length && <><dt className="text-zinc-500">Kaçınılan</dt><dd>{identity.avoid.join(", ")}</dd></>}
          <dt className="text-zinc-500">Tema prompt&apos;u</dt><dd className="text-xs text-zinc-600">{identity.themePrompt}</dd>
        </dl>
      )}

      {theme && themeUrl && (
        <div className="text-sm">
          <div className="mb-1 text-zinc-500">Ana tema · {formatUsd(theme.cost_usd)} · {formatDate(theme.created_at)}</div>
          <audio controls preload="none" src={themeUrl} className="w-full" />
        </div>
      )}

      {(audio.emotionThemes.size > 0 || identity?.emotionThemes?.length) && (
        <div className="text-sm">
          <div className="mb-1 text-zinc-500">Duygu temaları</div>
          <ul className="flex flex-col gap-2">
            {EMOTION_THEME_KEYS.map((emotion) => {
              const t = audio.emotionThemes.get(emotion);
              const url = t?.storage_path ? urls.get(t.storage_path) : undefined;
              const prompt = identity?.emotionThemes?.find((e) => e.emotion === emotion)?.prompt;
              return (
                <li key={emotion} className="flex flex-wrap items-center gap-3">
                  <span className="w-36">{EMOTION_LABELS[emotion]}</span>
                  {t ? (
                    <span className="text-xs text-zinc-500">{formatUsd(t.cost_usd)} · {formatDate(t.created_at)}</span>
                  ) : (
                    <span className="text-xs text-amber-700">henüz üretilmedi</span>
                  )}
                  {url && <audio controls preload="none" src={url} className="h-8" />}
                  {prompt && <span className="basis-full text-xs text-zinc-500">{prompt}</span>}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {!!locationRecipes.length && (
        <div className="text-sm">
          <div className="mb-1 text-zinc-500">Mekân → AI ortam katmanları</div>
          <ul className="flex flex-col gap-2 text-xs text-zinc-600">
            {locationRecipes.map((loc) => (
              <li key={loc.slug}>
                <div className="font-medium text-zinc-800">{loc.name}</div>
                <ul className="mt-0.5 list-disc pl-4">
                  {loc.layers.map((layer) => (
                    <li key={layer.bed}>{layer.prompt}</li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </div>
      )}

      {!!audio.beds.length && (
        <div className="text-sm">
          <div className="mb-1 text-zinc-500">Arka plan sesleri</div>
          <ul className="flex flex-col gap-2">
            {audio.beds.map((bed) => {
              const t = audio.tracks.get(bed);
              const url = t?.storage_path ? urls.get(t.storage_path) : undefined;
              const kind = isLocationBed(bed) ? "mekân" : WEATHER.has(bed) ? "hava" : "katalog";
              return (
                <li key={bed} className="flex flex-wrap items-center gap-3">
                  <span className="min-w-48 max-w-md">
                    {ambienceLabel(bed, labels)}
                    <span className="ml-1 text-xs text-zinc-400">{kind}</span>
                  </span>
                  {t ? (
                    <span className="text-xs text-zinc-500">
                      {t.scope === "global" ? (t.meta?.sourceBookId === bookId ? "kütüphane (bu kitap için üretildi)" : "kütüphaneden") : "bu kitaba özel"}
                    </span>
                  ) : (
                    <span className="text-xs text-amber-700">henüz üretilmedi</span>
                  )}
                  {url && <audio controls loop preload="none" src={url} className="h-8" />}
                  {isLocationBed(bed) && t?.meta?.soundPrompt && (
                    <span className="basis-full text-xs text-zinc-500">{t.meta.soundPrompt}</span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
