"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { AMBIENCE_BEDS, isLocationBed, WEATHER_LABELS, type BedKey, type Weather } from "@/lib/ai/ambience";
import { EMOTION_THEME_KEYS, EMOTION_LABELS, type EmotionThemeKey } from "@/lib/ai/emotions";

export type SoundFilterScene = {
  idx: number;
  label: string;
  emotion: EmotionThemeKey | null;
  beds: BedKey[];
  weather: Weather | null;
};

type MusicFilter = "theme" | EmotionThemeKey;
type BedFilter = string;

type Props = {
  bookId: string;
  currentScene: number;
  scenes: SoundFilterScene[];
  bedLabels?: ReadonlyMap<string, string>;
};

export function SoundFilter({ bookId, currentScene, scenes, bedLabels }: Props) {
  const [music, setMusic] = useState<MusicFilter | null>(null);
  const [bed, setBed] = useState<BedFilter | null>(null);

  const musicOptions = useMemo(() => {
    const counts = new Map<MusicFilter, number>();
    counts.set("theme", scenes.filter((s) => !s.emotion).length);
    for (const e of EMOTION_THEME_KEYS) counts.set(e, scenes.filter((s) => s.emotion === e).length);
    return (["theme", ...EMOTION_THEME_KEYS] as MusicFilter[]).filter((k) => (counts.get(k) ?? 0) > 0)
      .map((k) => ({ key: k, count: counts.get(k) ?? 0, label: k === "theme" ? "Ana tema" : EMOTION_LABELS[k] }));
  }, [scenes]);

  const bedOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of scenes) {
      for (const b of s.beds) counts.set(b, (counts.get(b) ?? 0) + 1);
      if (s.weather && s.weather !== "none") counts.set(s.weather, (counts.get(s.weather) ?? 0) + 1);
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([key, count]) => ({
        key,
        count,
        label:
          bedLabels?.get(key) ??
          (WEATHER_LABELS as Record<string, string>)[key] ??
          AMBIENCE_BEDS[key as keyof typeof AMBIENCE_BEDS]?.label ??
          key,
        kind: (isLocationBed(key) ? "mekân" : key in WEATHER_LABELS ? "hava" : "katalog") as "mekân" | "hava" | "katalog",
      }));
  }, [scenes, bedLabels]);

  const matches = useMemo(() => {
    if (!music && !bed) return [];
    return scenes.filter((s) => {
      if (music === "theme" && s.emotion) return false;
      if (music && music !== "theme" && s.emotion !== music) return false;
      if (bed && !s.beds.includes(bed as BedKey) && s.weather !== bed) return false;
      return true;
    });
  }, [scenes, music, bed]);

  const clear = () => {
    setMusic(null);
    setBed(null);
  };

  return (
    <section className="flex flex-col gap-3 text-sm">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">Ses filtresi</h3>
        {(music || bed) && (
          <button type="button" className="text-xs text-zinc-500 underline" onClick={clear}>
            Temizle
          </button>
        )}
      </div>

      <div>
        <p className="mb-1 text-xs text-zinc-500">Müzik</p>
        <ul className="flex flex-wrap gap-1">
          {musicOptions.map((o) => (
            <li key={o.key}>
              <button
                type="button"
                onClick={() => setMusic((m) => (m === o.key ? null : o.key))}
                className={`rounded border px-2 py-0.5 text-xs ${music === o.key ? "border-zinc-800 bg-zinc-800 text-white" : "border-zinc-200 hover:border-zinc-400"}`}
              >
                {o.label} <span className="opacity-70">{o.count}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>

      <div>
        <p className="mb-1 text-xs text-zinc-500">Arka plan</p>
        <ul className="flex max-h-40 flex-col gap-0.5 overflow-y-auto">
          {bedOptions.map((o) => (
            <li key={o.key}>
              <button
                type="button"
                onClick={() => setBed((b) => (b === o.key ? null : o.key))}
                className={`flex w-full items-center justify-between rounded px-2 py-1 text-left text-xs ${bed === o.key ? "bg-zinc-800 text-white" : "hover:bg-zinc-50"}`}
              >
                <span className="truncate">
                  {o.label}
                  <span className={`ml-1 ${bed === o.key ? "text-zinc-300" : "text-zinc-400"}`}>{o.kind}</span>
                </span>
                <span className="shrink-0 tabular-nums opacity-70">{o.count}</span>
              </button>
            </li>
          ))}
          {!bedOptions.length && <li className="text-xs text-zinc-400">Henüz arka plan yok</li>}
        </ul>
      </div>

      {(music || bed) && (
        <div>
          <p className="mb-1 text-xs text-zinc-500">{matches.length} sahne</p>
          <ul className="flex max-h-56 flex-col gap-0.5 overflow-y-auto">
            {matches.map((s) => (
              <li key={s.idx}>
                <Link
                  href={`/books/${bookId}/read?scene=${s.idx}`}
                  className={`block truncate rounded px-2 py-1 text-xs hover:bg-zinc-50 ${s.idx === currentScene ? "bg-zinc-100 font-medium" : ""}`}
                >
                  {s.label}
                </Link>
              </li>
            ))}
            {!matches.length && <li className="text-xs text-zinc-400">Eşleşen sahne yok</li>}
          </ul>
        </div>
      )}
    </section>
  );
}
