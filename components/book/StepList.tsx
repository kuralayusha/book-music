import { StatusBadge } from "@/components/StatusBadge";
import { STEP_FRIENDLY, STEP_LABELS, type StepName } from "@/lib/pipeline/types";
import { STEP_STATUS_LABELS, formatMs } from "@/lib/format";

export type StepRow = {
  step: string;
  status: string;
  progress: number | null;
  detail: string | null;
  started_at: string | null;
  finished_at: string | null;
  error: string | null;
};

export function StepList({ order, steps }: { order: readonly StepName[]; steps: StepRow[] }) {
  const stepMap = new Map(steps.map((s) => [s.step, s]));
  return (
    <ol className="flex flex-col gap-1 text-sm">
      {order.map((name) => {
        const s = stepMap.get(name);
        const status = s?.status ?? "pending";
        return (
          <li key={name} className="flex items-center gap-3">
            <span className="w-56">{STEP_LABELS[name]}</span>
            <StatusBadge status={status} label={STEP_STATUS_LABELS[status]} />
            {status === "running" && (
              <span className="h-1.5 w-32 overflow-hidden rounded bg-zinc-200">
                <span className="block h-full bg-blue-500" style={{ width: `${Math.round((s?.progress ?? 0) * 100)}%` }} />
              </span>
            )}
            {status === "running" && <span className="text-xs text-blue-700">{STEP_FRIENDLY[name]}…</span>}
            {s?.detail && <span className="text-xs text-zinc-500">{s.detail}</span>}
            {s?.started_at && s?.finished_at && status !== "skipped" && (
              <span className="text-xs text-zinc-400">{formatMs(new Date(s.finished_at).getTime() - new Date(s.started_at).getTime())}</span>
            )}
            {s?.error && <span className="text-xs text-red-700">{s.error}</span>}
          </li>
        );
      })}
    </ol>
  );
}
