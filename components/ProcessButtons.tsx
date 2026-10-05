"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function ProcessButtons({ bookId, running }: { bookId: string; running: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start(reset: boolean) {
    if (reset && !window.confirm("Tüm paragraf, sahne ve mekân verileri silinip kitap baştan işlenecek. Emin misin?")) return;
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/books/${bookId}/process${reset ? "?reset=1" : ""}`, { method: "POST" });
    if (!res.ok) setError((await res.json().catch(() => null))?.error ?? `HTTP ${res.status}`);
    setBusy(false);
    router.refresh();
  }

  return (
    <div className="flex items-center gap-2">
      <button className="btn" disabled={busy || running} onClick={() => start(false)}>
        Devam et / tekrar dene
      </button>
      <button className="btn-secondary" disabled={busy || running} onClick={() => start(true)}>
        Baştan işle
      </button>
      {error && <span className="text-sm text-red-700">{error}</span>}
    </div>
  );
}
