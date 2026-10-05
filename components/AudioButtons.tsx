"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useState } from "react";
import type { AudioMusicBackend, AudioSfxBackend } from "@/lib/audio/types";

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

const MUSIC_OPTIONS: { id: AudioMusicBackend; label: string; hint: string }[] = [
  { id: "fal", label: "fal · Lyria 3 Pro", hint: "Mevcut varsayılan; ~$0.08 / tema" },
  { id: "elevenlabs", label: "ElevenLabs Music v2.5", hint: "Doğrudan API; Creator üstü ~$0.16/dk → 45 sn ~$0.12" },
];

const SFX_OPTIONS: { id: AudioSfxBackend; label: string; hint: string }[] = [
  { id: "fal", label: "fal · ElevenLabs SFX", hint: "fal üzerinden; $0.04 / 20 sn yatak" },
  { id: "elevenlabs", label: "ElevenLabs SFX doğrudan", hint: "Kendi API anahtarın; kredi tablosu üzerinden" },
];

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
  const [music, setMusic] = useState<AudioMusicBackend>("fal");
  const [emotionMusic, setEmotionMusic] = useState<AudioMusicBackend>("fal");
  const [sfx, setSfx] = useState<AudioSfxBackend>("fal");
  const [estimate, setEstimate] = useState<{ key: string; data: Estimate } | null>(null);

  const scope = scopes.find((s) => s.only === scopeOnly) ?? scopes[0];
  const estimateKey = scope
    ? `${scope.only ?? "all"}|${scope.needsTheme ? music : "-"}|${scope.needsEmotionThemes ? emotionMusic : "-"}|${scope.needsAmbience ? sfx : "-"}`
    : "";
  const currentEstimate = estimate?.key === estimateKey ? estimate.data : null;

  useEffect(() => {
    if (!open || !scope || !estimateKey) return;
    const ac = new AbortController();
    const qs = new URLSearchParams();
    if (scope.only) qs.set("only", scope.only);
    if (scope.needsTheme) qs.set("music", music);
    if (scope.needsEmotionThemes) qs.set("emotionMusic", emotionMusic);
    if (scope.needsAmbience) qs.set("sfx", sfx);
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
  }, [open, bookId, scope, music, emotionMusic, sfx, estimateKey]);

  async function start() {
    if (!scope) return;
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/books/${bookId}/audio`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        only: scope.only,
        music: scope.needsTheme ? music : undefined,
        emotionMusic: scope.needsEmotionThemes ? emotionMusic : undefined,
        sfx: scope.needsAmbience ? sfx : undefined,
      }),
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
            <p className="mt-1 text-sm text-zinc-500">Kapsamı ve sağlayıcıları seç; tahmini maliyet güncellenir.</p>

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

            {scope?.needsTheme && (
              <fieldset className="mt-4">
                <legend className="text-sm font-medium">Ana tema (sakin)</legend>
                <div className="mt-2 flex flex-col gap-2">
                  {MUSIC_OPTIONS.map((o) => (
                    <label key={o.id} className="flex cursor-pointer gap-2 rounded-md border border-zinc-200 p-2 text-sm has-[:checked]:border-zinc-900">
                      <input type="radio" name="music-backend" className="mt-0.5" checked={music === o.id} onChange={() => setMusic(o.id)} />
                      <span>
                        <span className="font-medium">{o.label}</span>
                        <span className="mt-0.5 block text-xs text-zinc-500">{o.hint}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}

            {scope?.needsEmotionThemes && (
              <fieldset className="mt-4">
                <legend className="text-sm font-medium">Duygu temaları (4 varyant)</legend>
                <div className="mt-2 flex flex-col gap-2">
                  {MUSIC_OPTIONS.map((o) => (
                    <label key={`emo-${o.id}`} className="flex cursor-pointer gap-2 rounded-md border border-zinc-200 p-2 text-sm has-[:checked]:border-zinc-900">
                      <input
                        type="radio"
                        name="emotion-music-backend"
                        className="mt-0.5"
                        checked={emotionMusic === o.id}
                        onChange={() => setEmotionMusic(o.id)}
                      />
                      <span>
                        <span className="font-medium">{o.label}</span>
                        <span className="mt-0.5 block text-xs text-zinc-500">{o.hint} · mutluluk/üzüntü/heyecan/korku</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}

            {scope?.needsAmbience && (
              <fieldset className="mt-4">
                <legend className="text-sm font-medium">Arka plan sesleri</legend>
                <div className="mt-2 flex flex-col gap-2">
                  {SFX_OPTIONS.map((o) => (
                    <label key={o.id} className="flex cursor-pointer gap-2 rounded-md border border-zinc-200 p-2 text-sm has-[:checked]:border-zinc-900">
                      <input type="radio" name="sfx-backend" className="mt-0.5" checked={sfx === o.id} onChange={() => setSfx(o.id)} />
                      <span>
                        <span className="font-medium">{o.label}</span>
                        <span className="mt-0.5 block text-xs text-zinc-500">{o.hint}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}

            <div className="mt-4 rounded-md bg-zinc-50 p-3 text-sm">
              {!currentEstimate ? (
                <p className="text-zinc-500">Tahmin hesaplanıyor…</p>
              ) : (
                <ul className="flex flex-col gap-1 text-zinc-700">
                  {currentEstimate.directorUsd > 0 && <li>Ses kimliği (Claude): {usd(currentEstimate.directorUsd)}</li>}
                  {currentEstimate.themeUsd > 0 && (
                    <li>
                      Ana tema ({currentEstimate.musicModel}): {usd(currentEstimate.themeUsd)}
                      {music === "elevenlabs" && <span className="text-zinc-500"> · Creator üstü dakika varsayımı</span>}
                    </li>
                  )}
                  {currentEstimate.emotionThemesUsd > 0 && (
                    <li>
                      Duygu temaları ({currentEstimate.emotionMusicModel}): {usd(currentEstimate.emotionThemesUsd)}
                      <span className="text-zinc-500"> · {currentEstimate.emotionThemesToGenerate} varyant</span>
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
