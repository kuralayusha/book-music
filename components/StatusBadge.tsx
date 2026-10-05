const COLORS: Record<string, string> = {
  uploaded: "bg-zinc-100 text-zinc-700",
  pending: "bg-zinc-100 text-zinc-600",
  processing: "bg-blue-100 text-blue-800",
  queued: "bg-amber-100 text-amber-800",
  running: "bg-blue-100 text-blue-800",
  ready: "bg-green-100 text-green-800",
  done: "bg-green-100 text-green-800",
  success: "bg-green-100 text-green-800",
  skipped: "bg-zinc-100 text-zinc-500",
  failed: "bg-red-100 text-red-800",
  error: "bg-red-100 text-red-800",
  warn: "bg-amber-100 text-amber-800",
  info: "bg-zinc-100 text-zinc-700",
  debug: "bg-zinc-50 text-zinc-500",
};

export function StatusBadge({ status, label }: { status: string; label?: string }) {
  return (
    <span className={`inline-block rounded px-1.5 py-0.5 text-xs font-medium ${COLORS[status] ?? "bg-zinc-100"}`}>
      {label ?? status}
    </span>
  );
}
