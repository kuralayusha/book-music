import type { QualityCheck } from "@/lib/quality";

const ICON = { ok: "✓", warn: "!", info: "i" } as const;
const COLOR = { ok: "bg-emerald-100 text-emerald-800", warn: "bg-amber-100 text-amber-800", info: "bg-zinc-100 text-zinc-600" } as const;

export function QualityReport({ checks }: { checks: QualityCheck[] }) {
  if (!checks.length) return <p className="text-sm text-zinc-400">Sahne yok.</p>;
  return (
    <ul className="flex flex-col gap-1.5 text-sm">
      {checks.map((c) => (
        <li key={c.id} className="flex items-start gap-2">
          <span className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-xs font-bold ${COLOR[c.level]}`}>{ICON[c.level]}</span>
          <span>
            <span className="font-medium">{c.title}</span> <span className="text-zinc-500">— {c.detail}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
