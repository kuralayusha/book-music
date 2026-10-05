import Link from "next/link";
import { gateway } from "ai";
import { createClient } from "@/lib/supabase/server";
import { AiCallsTable, AI_CALL_COLUMNS, type AiCallRow } from "@/components/logs/AiCallsTable";
import { EventsTable, EVENT_COLUMNS, type EventRow } from "@/components/logs/EventsTable";
import { formatMs, formatNumber, formatUsd } from "@/lib/format";
import { refreshCosts } from "./actions";

type Search = { book?: string; step?: string; model?: string; status?: string; level?: string };

async function getGatewayCredits() {
  try {
    return await gateway.getCredits();
  } catch {
    return null;
  }
}

function Breakdown({
  title,
  rows,
  label,
}: {
  title: string;
  label: (r: Record<string, unknown>) => React.ReactNode;
  rows: Array<Record<string, unknown>>;
}) {
  return (
    <section className="card">
      <h2 className="mb-2 font-medium">{title}</h2>
      {!rows.length ? (
        <p className="text-sm text-zinc-500">Kayıt yok.</p>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th></th>
              <th className="text-right">Çağrı</th>
              <th className="text-right">Hatalı</th>
              <th className="text-right">Girdi tok.</th>
              <th className="text-right">Çıktı tok.</th>
              <th className="text-right">Maliyet</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td>{label(r)}</td>
                <td className="text-right tabular-nums">{formatNumber(r.calls as number)}</td>
                <td className="text-right tabular-nums">{formatNumber((r.failed_calls as number) ?? null)}</td>
                <td className="text-right tabular-nums">{formatNumber(r.input_tokens as number)}</td>
                <td className="text-right tabular-nums">{formatNumber(r.output_tokens as number)}</td>
                <td className="text-right tabular-nums">{formatUsd(r.cost_usd as number)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

export default async function LogsPage({ searchParams }: PageProps<"/logs">) {
  const sp = (await searchParams) as Search;
  const supabase = await createClient();

  let callsQuery = supabase.from("book_music_ai_calls").select(AI_CALL_COLUMNS).order("created_at", { ascending: false }).limit(200);
  if (sp.book) callsQuery = callsQuery.eq("book_id", sp.book);
  if (sp.step) callsQuery = callsQuery.eq("step", sp.step);
  if (sp.model) callsQuery = callsQuery.eq("model", sp.model);
  if (sp.status) callsQuery = callsQuery.eq("status", sp.status);

  let eventsQuery = supabase.from("book_music_events").select(EVENT_COLUMNS).order("created_at", { ascending: false }).limit(200);
  if (sp.book) eventsQuery = eventsQuery.eq("book_id", sp.book);
  if (sp.level) eventsQuery = eventsQuery.eq("level", sp.level);

  const [{ data: byBook }, { data: byStep }, { data: byModel }, { data: daily }, { data: cache }, { data: calls }, { data: events }, credits] =
    await Promise.all([
      supabase.from("book_music_cost_by_book").select("*").order("cost_usd", { ascending: false }),
      supabase.from("book_music_cost_by_step").select("*").order("cost_usd", { ascending: false }),
      supabase.from("book_music_cost_by_model").select("*").order("cost_usd", { ascending: false }),
      supabase.from("book_music_cost_daily").select("*").order("day", { ascending: false }).limit(30),
      supabase.from("book_music_cache_by_step_model").select("step, model, calls, input_tokens, cached_tokens").order("input_tokens", { ascending: false }),
      callsQuery,
      eventsQuery,
      getGatewayCredits(),
    ]);

  const books = byBook ?? [];
  const totals = books.reduce(
    (t, b) => ({
      cost: t.cost + Number(b.cost_usd),
      calls: t.calls + Number(b.calls),
      failed: t.failed + Number(b.failed_calls),
      pending: t.pending + Number(b.pending_cost_calls),
      input: t.input + Number(b.input_tokens),
      output: t.output + Number(b.output_tokens),
      duration: t.duration + Number(b.duration_ms),
    }),
    { cost: 0, calls: 0, failed: 0, pending: 0, input: 0, output: 0, duration: 0 },
  );
  const bookTitles = new Map(books.filter((b) => b.book_id).map((b) => [b.book_id as string, (b.title as string) ?? "?"]));
  const steps = [...new Set((byStep ?? []).map((s) => s.step as string))];
  const modelsList = [...new Set((byModel ?? []).map((m) => m.model as string))];
  const filterActive = Object.values(sp).some(Boolean);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">Loglar ve Maliyet</h1>
        <form action={refreshCosts}>
          <button className="btn-secondary" type="submit">Maliyetleri yenile</button>
        </form>
      </div>

      <section className="card flex flex-wrap gap-8 text-sm">
        <div><div className="text-zinc-500">Toplam AI harcaması</div><div className="text-2xl font-semibold">{formatUsd(totals.cost)}</div></div>
        <div><div className="text-zinc-500">Çağrı</div><div className="text-2xl">{formatNumber(totals.calls)}</div></div>
        <div><div className="text-zinc-500">Hatalı çağrı</div><div className="text-2xl">{formatNumber(totals.failed)}</div></div>
        <div><div className="text-zinc-500">Girdi / çıktı token</div><div className="text-2xl">{formatNumber(totals.input)} / {formatNumber(totals.output)}</div></div>
        <div><div className="text-zinc-500">Toplam AI süresi</div><div className="text-2xl">{formatMs(totals.duration)}</div></div>
        {credits && (
          <div><div className="text-zinc-500">AI Gateway bakiyesi</div><div className="text-2xl">{formatUsd(credits.balance, 2)}</div><div className="text-xs text-zinc-400">toplam harcanan {formatUsd(credits.totalUsed, 2)} (tüm takım)</div></div>
        )}
        {totals.pending > 0 && <div className="self-center text-amber-700">{totals.pending} çağrının maliyeti henüz gelmedi — “Maliyetleri yenile”</div>}
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Breakdown
          title="Kitaba göre"
          rows={books}
          label={(r) => (r.book_id ? <Link className="hover:underline" href={`/logs?book=${r.book_id}`}>{(r.title as string) ?? "silinmiş kitap"}</Link> : "—")}
        />
        <Breakdown title="Adıma göre" rows={byStep ?? []} label={(r) => <Link className="hover:underline" href={`/logs?step=${r.step}`}>{r.step as string}</Link>} />
        <Breakdown title="Modele göre" rows={byModel ?? []} label={(r) => <Link className="hover:underline" href={`/logs?model=${encodeURIComponent(r.model as string)}`}>{r.model as string}</Link>} />
        <Breakdown title="Güne göre (son 30 gün, UTC)" rows={daily ?? []} label={(r) => r.day as string} />
      </div>

      <section className="card">
        <h2 className="mb-1 font-medium">Prompt önbelleği</h2>
        <p className="mb-2 text-xs text-zinc-500">Girdi token&apos;larının ne kadarının sağlayıcı önbelleğinden geldiği; önbellekten okunan token daha ucuza faturalanır.</p>
        {!cache?.length ? (
          <p className="text-sm text-zinc-500">Kayıt yok.</p>
        ) : (
          <table className="table">
            <thead><tr><th>Adım</th><th>Model</th><th className="text-right">Çağrı</th><th className="text-right">Girdi tok.</th><th className="text-right">Önbellekten</th><th className="text-right">Oran</th></tr></thead>
            <tbody>
              {cache.map((r) => (
                <tr key={`${r.step}|${r.model}`}>
                  <td>{r.step}</td>
                  <td className="text-xs">{r.model}</td>
                  <td className="text-right tabular-nums">{formatNumber(r.calls)}</td>
                  <td className="text-right tabular-nums">{formatNumber(r.input_tokens)}</td>
                  <td className="text-right tabular-nums">{formatNumber(r.cached_tokens)}</td>
                  <td className="text-right tabular-nums">%{r.input_tokens ? Math.round((Number(r.cached_tokens) / Number(r.input_tokens)) * 100) : 0}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="card">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
          <h2 className="font-medium">AI çağrıları (son 200)</h2>
          <form className="flex flex-wrap items-end gap-2 text-sm">
            <select name="book" defaultValue={sp.book ?? ""} className="input w-auto">
              <option value="">Tüm kitaplar</option>
              {[...bookTitles].map(([id, title]) => <option key={id} value={id}>{title}</option>)}
            </select>
            <select name="step" defaultValue={sp.step ?? ""} className="input w-auto">
              <option value="">Tüm adımlar</option>
              {steps.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            <select name="model" defaultValue={sp.model ?? ""} className="input w-auto">
              <option value="">Tüm modeller</option>
              {modelsList.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
            <select name="status" defaultValue={sp.status ?? ""} className="input w-auto">
              <option value="">Tüm durumlar</option>
              <option value="success">success</option>
              <option value="error">error</option>
              <option value="running">running</option>
            </select>
            <select name="level" defaultValue={sp.level ?? ""} className="input w-auto">
              <option value="">Tüm log seviyeleri</option>
              <option value="info">info</option>
              <option value="warn">warn</option>
              <option value="error">error</option>
            </select>
            <button className="btn" type="submit">Filtrele</button>
            {filterActive && <Link className="btn-secondary" href="/logs">Temizle</Link>}
          </form>
        </div>
        <AiCallsTable rows={(calls ?? []) as AiCallRow[]} bookTitles={bookTitles} />
      </section>

      <section className="card">
        <h2 className="mb-2 font-medium">Olay logu (son 200)</h2>
        <EventsTable rows={(events ?? []) as EventRow[]} bookTitles={bookTitles} />
      </section>
    </div>
  );
}
