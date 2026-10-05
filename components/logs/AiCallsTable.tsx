import { StatusBadge } from "@/components/StatusBadge";
import { formatDate, formatMs, formatNumber, formatUsd } from "@/lib/format";

export type AiCallRow = {
  id: string;
  created_at: string;
  book_id: string | null;
  step: string;
  scene_idx: number | null;
  operation: string;
  model: string;
  provider_name: string | null;
  generation_id: string | null;
  status: string;
  attempt: number;
  input_tokens: number | null;
  output_tokens: number | null;
  reasoning_tokens: number | null;
  cached_tokens: number | null;
  cost_usd: number | null;
  cost_source: string | null;
  latency_ms: number | null;
  duration_ms: number | null;
  finish_reason: string | null;
  prompt_chars: number | null;
  error: string | null;
  meta: Record<string, unknown> | null;
};

export const AI_CALL_COLUMNS =
  "id, created_at, book_id, step, scene_idx, operation, model, provider_name, generation_id, status, attempt, input_tokens, output_tokens, reasoning_tokens, cached_tokens, cost_usd, cost_source, latency_ms, duration_ms, finish_reason, prompt_chars, error, meta";

export function AiCallsTable({ rows, bookTitles }: { rows: AiCallRow[]; bookTitles?: Map<string, string> }) {
  if (!rows.length) return <p className="text-sm text-zinc-500">Kayıt yok.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="table">
        <thead>
          <tr>
            <th>Zaman</th>
            {bookTitles && <th>Kitap</th>}
            <th>Adım</th>
            <th>Model</th>
            <th>Durum</th>
            <th className="text-right">Girdi tok.</th>
            <th className="text-right">Çıktı tok.</th>
            <th className="text-right">Maliyet</th>
            <th className="text-right">Süre</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td className="whitespace-nowrap text-xs text-zinc-500">{formatDate(r.created_at)}</td>
              {bookTitles && (
                <td className="max-w-40 truncate text-xs">{r.book_id ? bookTitles.get(r.book_id) ?? r.book_id.slice(0, 8) : "—"}</td>
              )}
              <td className="whitespace-nowrap">
                {r.step}
                {r.scene_idx !== null && <span className="text-xs text-zinc-500"> #{r.scene_idx + 1}</span>}
              </td>
              <td className="text-xs">
                {r.model}
                {r.provider_name && <div className="text-zinc-400">{r.provider_name}</div>}
              </td>
              <td>
                <StatusBadge status={r.status} />
                {r.attempt > 1 && <span className="ml-1 text-xs text-zinc-500">deneme {r.attempt}</span>}
              </td>
              <td className="text-right tabular-nums">{formatNumber(r.input_tokens)}</td>
              <td className="text-right tabular-nums">{formatNumber(r.output_tokens)}</td>
              <td className="text-right tabular-nums">
                {formatUsd(r.cost_usd, 5)}
                {r.cost_source === "estimated" && <div className="text-xs text-amber-700">tahmini</div>}
                {r.cost_source === "price_table" && <div className="text-xs text-zinc-400">liste fiyatı</div>}
              </td>
              <td className="text-right tabular-nums">{formatMs(r.duration_ms)}</td>
              <td>
                <details className="text-xs">
                  <summary className="cursor-pointer text-zinc-500">detay</summary>
                  <dl className="mt-1 grid max-w-md grid-cols-[auto_1fr] gap-x-2 gap-y-0.5">
                    <dt className="text-zinc-500">İşlem</dt><dd>{r.operation}</dd>
                    <dt className="text-zinc-500">Generation ID</dt><dd className="break-all">{r.generation_id ?? "—"}</dd>
                    <dt className="text-zinc-500">Bitiş nedeni</dt><dd>{r.finish_reason ?? "—"}</dd>
                    <dt className="text-zinc-500">İlk token</dt><dd>{formatMs(r.latency_ms)}</dd>
                    <dt className="text-zinc-500">Reasoning tok.</dt><dd>{formatNumber(r.reasoning_tokens)}</dd>
                    <dt className="text-zinc-500">Cache tok.</dt><dd>{formatNumber(r.cached_tokens)}</dd>
                    <dt className="text-zinc-500">Prompt karakter</dt><dd>{formatNumber(r.prompt_chars)}</dd>
                    {r.error && (<><dt className="text-red-700">Hata</dt><dd className="whitespace-pre-wrap break-all text-red-700">{r.error}</dd></>)}
                    {r.meta && Object.keys(r.meta).length > 0 && (
                      <><dt className="text-zinc-500">Meta</dt><dd><pre className="whitespace-pre-wrap break-all">{JSON.stringify(r.meta, null, 1)}</pre></dd></>
                    )}
                  </dl>
                </details>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
