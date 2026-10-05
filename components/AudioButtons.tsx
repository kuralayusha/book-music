"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useState } from "react";

export type AudioScope = {
  only: string | null;
  label: string;
  detail: string;
  needsTheme: boolean;
  needsEmotionThemes: boolean;
  needsAmbience: boolean;
};

type Estimate = {
  totalUsd: number;
  directorUsd: number;
  themeUsd: number;
  themeLoopUsd: number;
  emotionThemesUsd: number;
  ambienceUsd: number;
  musicModel: string;
  emotionMusicModel: string;
  sfxModel: string;
  newBeds: string[];
  reusedBeds: string[];
  emotionThemesToGenerate: number;
};

const usd = (n: number) => `$${n.toFixed(2)}`;

export function AudioButtons({
  bookId,
  scopes,
  disabled,
  hasTheme,
}: {
  bookId: string;
  scopes: AudioScope[];
  disabled: boolean;
  hasTheme: boolean;
}) {
  const router = useRouter();
  const titleId = useId();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scopeOnly, setScopeOnly] = useState<string | null>(scopes[0]?.only ?? null);
  const [estimate, setEstimate] = useState<{ key: string; data: Estimate } | null>(null);

  const scope = scopes.find((s) => s.only === scopeOnly) ?? scopes[0];
  const estimateKey = scope ? `${scope.only ?? "all"}` : "";
  const currentEstimate = estimate?.key === estimateKey ? estimate.data : null;

  useEffect(() => {
    if (!open || !scope || !estimateKey) return;
    const ac = new AbortController();
    const qs = new URLSearchParams();
    if (scope.only) qs.set("only", scope.only);
    const key = estimateKey;
    fetch(`/api/books/${bookId}/audio?${qs}`, { signal: ac.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? `HTTP ${res.status}`);
        return res.json() as Promise<Estimate>;
      })
      .then((data) => {
        setEstimate({ key, data });
        setError(null);
      })
      .catch((err) => {
        if (err.name === "AbortError") return;
        setError(err instanceof Error ? err.message : String(err));
      });
    return () => ac.abort();
  }, [open, bookId, scope, estimateKey]);

  async function start() {
    if (!scope) return;
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/books/${bookId}/audio`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ only: scope.only }),
    });
    if (!res.ok) setError((await res.json().catch(() => null))?.error ?? `HTTP ${res.status}`);
    else setOpen(false);
    setBusy(false);
    router.refresh();
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className="btn" disabled={busy || disabled} onClick={() => setOpen(true)}>
        {hasTheme ? "Sesleri yönet" : "Ses üret"}
      </button>
      {error && !open && <span className="text-sm text-red-700">{error}</span>}

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="presentation" onClick={() => !busy && setOpen(false)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-lg border border-zinc-200 bg-white p-4 shadow-lg"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 id={titleId} className="text-base font-medium">
              Ses üretimi
            </h3>
            <p className="mt-1 text-sm text-zinc-500">
              ElevenLabs Music v2.5 (composition plan) + SFX. Kapsamı seç; tahmini maliyet güncellenir.
            </p>

            <fieldset className="mt-4">
              <legend className="text-sm font-medium">Ne üretilecek</legend>
              <div className="mt-2 flex flex-col gap-2">
                {scopes.map((s) => (
                  <label key={s.only ?? "all"} className="flex cursor-pointer gap-2 rounded-md border border-zinc-200 p-2 text-sm has-[:checked]:border-zinc-900">
                    <input type="radio" name="audio-scope" className="mt-0.5" checked={scopeOnly === s.only} onChange={() => setScopeOnly(s.only)} />
                    <span>
                      <span className="font-medium">{s.label}</span>
                      <span className="mt-0.5 block text-xs text-zinc-500">{s.detail}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>

            <div className="mt-4 rounded-md bg-zinc-50 p-3 text-sm">
              {!currentEstimate ? (
                <p className="text-zinc-500">Tahmin hesaplanıyor…</p>
              ) : (
                <ul className="flex flex-col gap-1 text-zinc-700">
                  {currentEstimate.directorUsd > 0 && (
                    <li>Ses orkestrası (LLM): {usd(currentEstimate.directorUsd)}</li>
                  )}
                  {currentEstimate.themeUsd > 0 && (
                    <li>
                      Ana tema ({currentEstimate.musicModel}): {usd(currentEstimate.themeUsd)}
                      <span className="text-zinc-500"> · 45 sn · composition plan</span>
                    </li>
                  )}
                  {currentEstimate.themeLoopUsd > 0 && (
                    <li>
                      Loop glue: {usd(currentEstimate.themeLoopUsd)}
                      <span className="text-zinc-500"> · seamless join</span>
                    </li>
                  )}
                  {currentEstimate.emotionThemesUsd > 0 && (
                    <li>
                      Duygu temaları ({currentEstimate.emotionMusicModel}): {usd(currentEstimate.emotionThemesUsd)}
                      <span className="text-zinc-500"> · {currentEstimate.emotionThemesToGenerate} varyant · theme-conditioned</span>
                    </li>
                  )}
                  {currentEstimate.ambienceUsd > 0 && (
                    <li>
                      Arka plan ({currentEstimate.sfxModel}): {usd(currentEstimate.ambienceUsd)}
                      <span className="text-zinc-500">
                        {" "}
                        · {currentEstimate.newBeds.length} yeni
                        {currentEstimate.reusedBeds.length ? `, ${currentEstimate.reusedBeds.length} hazır` : ""}
                      </span>
                    </li>
                  )}
                  <li className="font-medium">Toplam ~{usd(currentEstimate.totalUsd)}</li>
                </ul>
              )}
            </div>

            {error && <p className="mt-2 text-sm text-red-700">{error}</p>}

            <div className="mt-4 flex justify-end gap-2">
              <button type="button" className="btn-secondary" disabled={busy} onClick={() => setOpen(false)}>
                Vazgeç
              </button>
              <button type="button" className="btn" disabled={busy || !currentEstimate} onClick={start}>
                {busy ? "Başlatılıyor…" : `Başlat (~${usd(currentEstimate?.totalUsd ?? 0)})`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
