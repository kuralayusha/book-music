import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { LiveProgress } from "@/components/LiveProgress";
import { estimateRemainingMs } from "@/lib/pipeline/eta";
import { ProcessButtons } from "@/components/ProcessButtons";
import { StatusBadge } from "@/components/StatusBadge";
import { AiCallsTable, AI_CALL_COLUMNS, type AiCallRow } from "@/components/logs/AiCallsTable";
import { EventsTable, EVENT_COLUMNS, type EventRow } from "@/components/logs/EventsTable";
import { PIPELINES } from "@/lib/pipeline/types";
import { majorLocationsOf, type BookProfile, type MusicIdentity } from "@/lib/ai/schemas";
import { ambienceLabel, asSceneInfo, sceneLayers, WEATHER_LABELS } from "@/lib/ai/ambience";
import { getBookStats } from "@/lib/book-stats";
import { qualityChecks } from "@/lib/quality";
import { audioStatus, layerLabelMap, locationLayerMap } from "@/lib/audio/store";
import { QualityReport } from "@/components/book/QualityReport";
import { StepList, type StepRow } from "@/components/book/StepList";
import { AudioSection } from "@/components/book/AudioSection";
import {
  BOOK_STATUS_LABELS,
  formatDate,
  formatEta,
  formatMs,
  formatNumber,
  formatUsd,
} from "@/lib/format";

export default async function BookPage({ params }: PageProps<"/books/[id]">) {
  const { id } = await params;
  const supabase = await createClient();

  const { data: book } = await supabase
    .from("book_music_books")
    .select("id, user_id, title, author, status, current_step, profile, music_identity, paragraph_count, scene_count, char_count, error, created_at")
    .eq("id", id)
    .maybeSingle();
  if (!book) notFound();

  const { data: run } = await supabase
    .from("book_music_pipeline_runs")
    .select("id, status, started_at, finished_at, error")
    .eq("book_id", id)
    .eq("kind", "text")
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const [{ data: steps }, { data: scenes }, { data: locations }, { data: costTotal }, { data: costSteps }, { data: calls }, { data: events }, stats, audio] =
    await Promise.all([
      run
        ? supabase.from("book_music_pipeline_steps").select("step, status, progress, detail, started_at, finished_at, error").eq("run_id", run.id)
        : Promise.resolve({ data: [] }),
      supabase.from("book_music_scenes").select("idx, start_paragraph, end_paragraph, location_id, analysis, boundary_reason").eq("book_id", id).order("idx"),
      supabase.from("book_music_locations").select("id, name, type").eq("book_id", id),
      supabase.from("book_music_cost_by_book").select("calls, failed_calls, pending_cost_calls, input_tokens, output_tokens, cost_usd, duration_ms").eq("book_id", id).maybeSingle(),
      supabase.from("book_music_cost_by_book_step").select("step, calls, failed_calls, input_tokens, output_tokens, cost_usd, duration_ms").eq("book_id", id),
      supabase.from("book_music_ai_calls").select(AI_CALL_COLUMNS).eq("book_id", id).order("created_at", { ascending: false }).limit(50),
      supabase.from("book_music_events").select(EVENT_COLUMNS).eq("book_id", id).order("created_at", { ascending: false }).limit(100),
      getBookStats(supabase, id),
      audioStatus(id),
    ]);

  const audioSteps = new Set<string>(PIPELINES.audio);
  const audioCostUsd = (costSteps ?? []).filter((c) => audioSteps.has(c.step)).reduce((sum, c) => sum + Number(c.cost_usd), 0);
  const locationMap = new Map((locations ?? []).map((l) => [l.id, l]));
  const profile = book.profile as BookProfile | null;
  const processing = book.status === "processing" || book.status === "queued";
  const layerMap = locationLayerMap(audio.locations);
  const layerLabels = layerLabelMap(audio.locations);
  const layers = (scenes ?? []).map((s) => sceneLayers(asSceneInfo(s.analysis), layerMap));
  const placeKey = (beds: string[]) => beds.join("|");
  const bedChanges = layers.reduce((n, l, i) => (i > 0 && placeKey(l.beds) !== placeKey(layers[i - 1].beds) ? n + 1 : n), 0);
  const bookSize = { userId: book.user_id as string, charCount: book.char_count as number | null };
  const eta =
    book.status === "processing" && run?.status === "running"
      ? await estimateRemainingMs(supabase, bookSize, "text", (steps ?? []) as StepRow[])
      : null;

  return (
    <div className="flex flex-col gap-6">
      <LiveProgress
        bookId={id}
        active={processing}
        status={book.status}
        messages={{ ready: "Kitap hazır, okumaya başlayabilirsin.", failed: "Kitap işlenirken bir hata oldu." }}
      />

      <section className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold">{book.title}</h1>
          {book.author && <p className="text-sm text-zinc-500">{book.author}</p>}
          <div className="mt-2 flex items-center gap-2 text-sm">
            <StatusBadge status={book.status} label={BOOK_STATUS_LABELS[book.status]} />
            <span className="text-zinc-500">
              {formatNumber(book.paragraph_count)} paragraf · {formatNumber(book.scene_count ?? scenes?.length)} sahne · {formatNumber(locations?.length)} mekân
            </span>
          </div>
          {book.error && <p className="mt-2 rounded-md bg-red-50 p-2 text-sm text-red-700">{book.error}</p>}
        </div>
        <div className="flex flex-col items-end gap-2">
          {book.status === "ready" && <Link className="btn" href={`/books/${id}/read`}>Okumaya başla</Link>}
          <ProcessButtons bookId={id} running={processing} />
        </div>
      </section>

      <section className="card">
        <h2 className="mb-2 font-medium">İşlem adımları</h2>
        {run && (
          <p className="mb-2 text-xs text-zinc-500">
            Son çalıştırma: {formatDate(run.started_at)} · <StatusBadge status={run.status} />
            {run.finished_at && <> · süre {formatMs(new Date(run.finished_at).getTime() - new Date(run.started_at).getTime())}</>}
            {eta !== null && <span className="text-blue-700"> · {formatEta(eta)}</span>}
          </p>
        )}
        {book.status === "queued" && (
          <p className="mb-2 text-sm text-amber-700">Başka bir kitabın işlenmesi sürüyor; bu kitap o bitince otomatik başlayacak.</p>
        )}
        <StepList order={PIPELINES.text} steps={(steps ?? []) as StepRow[]} />
      </section>

      <AudioSection
        bookId={id}
        book={bookSize}
        bookReady={book.status === "ready"}
        textRunning={processing}
        identity={book.music_identity as MusicIdentity | null}
        audio={audio}
        audioCostUsd={audioCostUsd}
      />

      {!!scenes?.length && (
        <section className="card">
          <h2 className="mb-2 font-medium">Kalite raporu</h2>
          <QualityReport
            checks={qualityChecks(stats, {
              hasTheme: !!audio.theme,
              missingBeds: audio.missingBeds.map((b) => ambienceLabel(b, layerLabels)),
              bedChanges,
            })}
          />
        </section>
      )}

      <section className="card">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="font-medium">Maliyet</h2>
          <Link className="text-sm text-zinc-500 underline" href={`/logs?book=${id}`}>Tüm loglar</Link>
        </div>
        <div className="mb-3 flex flex-wrap gap-6 text-sm">
          <div><div className="text-zinc-500">Toplam</div><div className="text-lg font-semibold">{formatUsd(costTotal?.cost_usd ?? 0)}</div></div>
          <div><div className="text-zinc-500">Çağrı</div><div className="text-lg">{formatNumber(costTotal?.calls ?? 0)}</div></div>
          <div><div className="text-zinc-500">Hatalı</div><div className="text-lg">{formatNumber(costTotal?.failed_calls ?? 0)}</div></div>
          <div><div className="text-zinc-500">Girdi / çıktı token</div><div className="text-lg">{formatNumber(costTotal?.input_tokens ?? 0)} / {formatNumber(costTotal?.output_tokens ?? 0)}</div></div>
          {!!costTotal?.pending_cost_calls && <div className="text-amber-700">{costTotal.pending_cost_calls} çağrının maliyeti henüz gelmedi</div>}
        </div>
        {!!costSteps?.length && (
          <table className="table">
            <thead><tr><th>Adım</th><th className="text-right">Çağrı</th><th className="text-right">Hatalı</th><th className="text-right">Girdi tok.</th><th className="text-right">Çıktı tok.</th><th className="text-right">Toplam süre</th><th className="text-right">Maliyet</th></tr></thead>
            <tbody>
              {costSteps.map((c) => (
                <tr key={c.step}>
                  <td>{c.step}</td>
                  <td className="text-right">{formatNumber(c.calls)}</td>
                  <td className="text-right">{formatNumber(c.failed_calls)}</td>
                  <td className="text-right">{formatNumber(c.input_tokens)}</td>
                  <td className="text-right">{formatNumber(c.output_tokens)}</td>
                  <td className="text-right">{formatMs(Number(c.duration_ms))}</td>
                  <td className="text-right">{formatUsd(c.cost_usd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {profile && (
        <section className="card text-sm">
          <h2 className="mb-2 font-medium">Kitap profili</h2>
          <dl className="grid grid-cols-[10rem_1fr] gap-x-4 gap-y-1">
            <dt className="text-zinc-500">Tür</dt><dd>{profile.genre.join(", ")}</dd>
            <dt className="text-zinc-500">Dönem / yer</dt><dd>{profile.era}</dd>
            <dt className="text-zinc-500">Evren</dt><dd>{profile.world.fantastical ? "Fantastik" : "Gerçekçi"} — {profile.world.rules}</dd>
            <dt className="text-zinc-500">Ton</dt><dd>{profile.tone.join(", ")}</dd>
            <dt className="text-zinc-500">Ana tema</dt><dd>{profile.centralTheme}</dd>
            <dt className="text-zinc-500">Ana mekânlar</dt><dd>{majorLocationsOf(profile).map((l) => l.name).join(", ") || "—"}</dd>
            <dt className="text-zinc-500">Karakterler</dt><dd>{profile.mainCharacters.map((c) => `${c.name} (${c.role})`).join(", ")}</dd>
            <dt className="text-zinc-500">Özet</dt><dd>{profile.synopsis}</dd>
          </dl>
        </section>
      )}

      {!!scenes?.length && (
        <section className="card p-0">
          <h2 className="p-4 pb-2 font-medium">Sahneler</h2>
          <div className="overflow-x-auto">
            <table className="table">
              <thead><tr><th>#</th><th>Paragraf</th><th>Mekân</th><th>Mekân sesi</th><th>Hava</th><th>Neden yeni sahne</th><th>Özet</th></tr></thead>
              <tbody>
                {scenes.map((s, i) => {
                  const a = asSceneInfo(s.analysis);
                  const loc = s.location_id ? locationMap.get(s.location_id) : null;
                  const beds = layers[i].beds;
                  return (
                    <tr key={s.idx}>
                      <td><Link className="hover:underline" href={`/books/${id}/read?scene=${s.idx}`}>{s.idx + 1}</Link></td>
                      <td className="whitespace-nowrap text-xs text-zinc-500">{s.start_paragraph}–{s.end_paragraph}</td>
                      <td className="text-xs">
                        {loc ? <>{loc.name}<div className="text-zinc-400">{loc.type}</div></> : a ? <span className="text-zinc-500">{a.locationName} (diğer)</span> : "—"}
                        {a && <div className="text-zinc-400">{a.indoor ? "iç mekân" : "dış mekân"}</div>}
                      </td>
                      <td className="text-xs">{beds.length ? beds.map((b) => ambienceLabel(b, layerLabels)).join(" + ") : <span className="text-zinc-400">—</span>}</td>
                      <td className="whitespace-nowrap text-xs">{a && a.weather !== "none" ? WEATHER_LABELS[a.weather] : <span className="text-zinc-400">—</span>}</td>
                      <td className="max-w-xs text-xs text-zinc-500">{s.boundary_reason}</td>
                      <td className="max-w-md text-xs">{a?.summary ?? "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="card">
        <h2 className="mb-2 font-medium">Son AI çağrıları</h2>
        <AiCallsTable rows={(calls ?? []) as AiCallRow[]} />
      </section>

      <section className="card">
        <h2 className="mb-2 font-medium">Olay logu</h2>
        <EventsTable rows={(events ?? []) as EventRow[]} />
      </section>
    </div>
  );
}
