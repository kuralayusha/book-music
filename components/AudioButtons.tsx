"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useState } from "react";
import { AUDIO_TARGETS, audioOnlyParam, type AudioTarget, type PromptMode } from "@/lib/audio/scopes";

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
  disabled,
  hasTheme,
  identityPlans,
}: {
  bookId: string;
  disabled: boolean;
  hasTheme: boolean;
  identityPlans: { theme: boolean; emotions: boolean };
}) {
  const router = useRouter();
  const titleId = useId();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [target, setTarget] = useState<AudioTarget>("all");
  const [mode, setMode] = useState<PromptMode>(hasTheme ? "reuse" : "redesign");
  const [estimate, setEstimate] = useState<{ key: string; data: Estimate } | null>(null);

  const reuseOk =
    target === "ambience" ||
    (target === "theme" && identityPlans.theme) ||
    (target === "emotions" && identityPlans.emotions) ||
    (target === "all" && identityPlans.theme && identityPlans.emotions);
  const promptMode: PromptMode = mode === "reuse" && !reuseOk ? "redesign" : mode;
  const only = audioOnlyParam(target, promptMode);
  const estimateKey = `${target}:${promptMode}`;
  const currentEstimate = estimate?.key === estimateKey ? estimate.data : null;

  const modeHint = useMemo(() => {
    if (promptMode === "redesign") {
      return target === "all"
        ? "Mevcut promptlar göz ardı edilir; orkestra her şeyi baştan yazar, ardından sesler üretilir."
        : "Orkestra ilgili promptları baştan yazar, sonra seçilen sesler üretilir.";
    }
    return "Kayıtlı prompt / composition plan ile yeniden üretilir; orkestra çalışmaz.";
  }, [promptMode, target]);

  useEffect(() => {
    if (mode === "reuse" && !reuseOk) setMode("redesign");
  }, [mode, reuseOk]);

  useEffect(() => {
    if (!open) return;
    const ac = new AbortController();
    const qs = new URLSearchParams({ force: "1" });
    if (only) qs.set("only", only);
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
  }, [open, bookId, only, estimateKey]);

  async function start() {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/books/${bookId}/audio`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ only, force: true }),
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
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          role="presentation"
          onClick={() => !busy && setOpen(false)}
        >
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
              ElevenLabs Music v2.5 + SFX. Önce kapsamı, sonra prompt davranışını seç.
            </p>

            <fieldset className="mt-4">
              <legend className="text-sm font-medium">Ne üretilecek</legend>
              <div className="mt-2 flex flex-col gap-2">
                {AUDIO_TARGETS.map((t) => (
                  <label
                    key={t.id}
                    className="flex cursor-pointer gap-2 rounded-md border border-zinc-200 p-2 text-sm has-[:checked]:border-zinc-900"
                  >
                    <input
                      type="radio"
                      name="audio-target"
                      className="mt-0.5"
                      checked={target === t.id}
                      onChange={() => setTarget(t.id)}
                    />
                    <span>
                      <span className="font-medium">{t.label}</span>
                      <span className="mt-0.5 block text-xs text-zinc-500">{t.detail}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>

            <fieldset className="mt-4">
              <legend className="text-sm font-medium">Promptlar</legend>
              <div className="mt-2 flex flex-col gap-2">
                <label
                  className={`flex gap-2 rounded-md border border-zinc-200 p-2 text-sm has-[:checked]:border-zinc-900 ${
                    reuseOk ? "cursor-pointer" : "cursor-not-allowed opacity-60"
                  }`}
                >
                  <input
                    type="radio"
                    name="audio-prompts"
                    className="mt-0.5"
                    checked={promptMode === "reuse"}
                    disabled={!reuseOk}
                    onChange={() => setMode("reuse")}
                  />
                  <span>
                    <span className="font-medium">Var olan promptları kullan</span>
                    <span className="mt-0.5 block text-xs text-zinc-500">
                      {reuseOk
                        ? "Kayıtlı plan ve SFX cümleleriyle yalnızca ses yeniden üretilir."
                        : "Bu kapsam için kayıtlı prompt/plan yok."}
                    </span>
                  </span>
                </label>
                <label className="flex cursor-pointer gap-2 rounded-md border border-zinc-200 p-2 text-sm has-[:checked]:border-zinc-900">
                  <input
                    type="radio"
                    name="audio-prompts"
                    className="mt-0.5"
                    checked={promptMode === "redesign"}
                    onChange={() => setMode("redesign")}
                  />
                  <span>
                    <span className="font-medium">Promptları baştan oluştur</span>
                    <span className="mt-0.5 block text-xs text-zinc-500">
                      {target === "all"
                        ? "Her şey en baştan: orkestra mevcut promptları yok sayar."
                        : "Orkestra bu kapsamın promptlarını yeniden yazar."}
                    </span>
                  </span>
                </label>
              </div>
              <p className="mt-2 text-xs text-zinc-500">{modeHint}</p>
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
                      <span className="text-zinc-500">
                        {" "}
                        · {currentEstimate.emotionThemesToGenerate} varyant
                      </span>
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
