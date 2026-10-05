import { StatusBadge } from "@/components/StatusBadge";
import { formatDate } from "@/lib/format";

export type EventRow = {
  id: number;
  created_at: string;
  book_id: string | null;
  run_id: string | null;
  step: string | null;
  level: string;
  message: string;
  data: unknown;
};

export const EVENT_COLUMNS = "id, created_at, book_id, run_id, step, level, message, data";

export function EventsTable({ rows, bookTitles }: { rows: EventRow[]; bookTitles?: Map<string, string> }) {
  if (!rows.length) return <p className="text-sm text-zinc-500">Kayıt yok.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="table">
        <thead>
          <tr>
            <th>Zaman</th>
            {bookTitles && <th>Kitap</th>}
            <th>Seviye</th>
            <th>Adım</th>
            <th>Mesaj</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((e) => (
            <tr key={e.id}>
              <td className="whitespace-nowrap text-xs text-zinc-500">{formatDate(e.created_at)}</td>
              {bookTitles && (
                <td className="max-w-40 truncate text-xs">{e.book_id ? bookTitles.get(e.book_id) ?? e.book_id.slice(0, 8) : "—"}</td>
              )}
              <td><StatusBadge status={e.level} /></td>
              <td className="text-xs">{e.step ?? "—"}</td>
              <td>
                {e.message}
                {e.data !== null && e.data !== undefined && (
                  <details className="text-xs">
                    <summary className="cursor-pointer text-zinc-500">veri</summary>
                    <pre className="mt-1 max-w-2xl whitespace-pre-wrap break-all">{JSON.stringify(e.data, null, 1)}</pre>
                  </details>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
