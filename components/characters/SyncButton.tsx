"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

type Props = { pending: number; ready: number; busy: boolean };

export function SyncButton({ pending, ready, busy }: Props) {
  const router = useRouter();
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const disabled = busy || working || ready === 0;

  async function sync() {
    setWorking(true);
    setError(null);
    try {
      const res = await fetch("/api/characters/sync", { method: "POST" });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? "Senkron başlatılamadı");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Senkron başlatılamadı");
    } finally {
      setWorking(false);
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <button className="btn" type="button" disabled={disabled} onClick={sync}>
        {working || busy ? "Senkron…" : pending ? `Sync (${pending})` : "Sync"}
      </button>
      {error && <p className="text-xs text-red-600">{error}</p>}
    </div>
  );
}
