"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { AudioEngine, type TrackRef } from "./AudioEngine";

type Labeled = TrackRef & { label: string };

export type SceneTracks = {
  music: Labeled | null;
  nextMusic: TrackRef | null;
  beds: Labeled[];
  nextBeds: TrackRef[];
  weather: Labeled | null;
  nextWeather: TrackRef | null;
};

type Prefs = { enabled: boolean; music: number; ambience: number; weather: number; muted: boolean };

const PREFS_KEY = "book-music:audio";
const DEFAULT_PREFS: Prefs = { enabled: false, music: 0.8, ambience: 0.8, weather: 0.8, muted: false };

function readPrefs(): Prefs {
  try {
    return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}") };
  } catch {
    return DEFAULT_PREFS;
  }
}

const AudioSceneContext = createContext<(scene: SceneTracks | null) => void>(() => {});

/** Lives in the reader layout so playback survives scene navigation. */
export function AudioProvider({ children }: { children: ReactNode }) {
  const engineRef = useRef<AudioEngine | null>(null);
  const sceneRef = useRef<SceneTracks | null>(null);
  const [scene, setSceneState] = useState<SceneTracks | null>(null);
  // Controls render only after a scene registers (client-side), so this can't cause a hydration mismatch.
  const [prefs, setPrefs] = useState<Prefs>(() => (typeof window === "undefined" ? DEFAULT_PREFS : readPrefs()));
  const [playing, setPlaying] = useState(false);

  const apply = useCallback((s: SceneTracks | null) => {
    const engine = engineRef.current;
    if (!engine) return;
    void engine.play("music", s?.music ?? null);
    void engine.playPlaces(s?.beds ?? []);
    void engine.play("weather", s?.weather ?? null);
    engine.preload(s?.nextMusic ?? null, "music");
    engine.preloadPlaces(s?.nextBeds ?? []);
    engine.preload(s?.nextWeather ?? null, "weather");
  }, []);

  const setScene = useCallback(
    (s: SceneTracks | null) => {
      sceneRef.current = s;
      setSceneState(s);
      apply(s);
    },
    [apply],
  );

  const updatePrefs = useCallback((patch: Partial<Prefs>) => {
    setPrefs((p) => {
      const next = { ...p, ...patch };
      localStorage.setItem(PREFS_KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  const start = useCallback(async () => {
    engineRef.current ??= new AudioEngine();
    await engineRef.current.resume();
    setPlaying(engineRef.current.running);
    apply(sceneRef.current);
  }, [apply]);

  const stop = useCallback(() => {
    engineRef.current?.close();
    engineRef.current = null;
    setPlaying(false);
    updatePrefs({ enabled: false });
  }, [updatePrefs]);

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.setVolume("music", prefs.music);
    engine.setVolume("ambience", prefs.ambience);
    engine.setVolume("weather", prefs.weather);
    engine.setMuted(prefs.muted);
  }, [prefs, playing]);

  // Autoplay needs a gesture: if the user enabled sound before, start on the first one.
  useEffect(() => {
    if (!prefs.enabled || playing) return;
    const onGesture = () => void start();
    window.addEventListener("pointerdown", onGesture, { once: true });
    window.addEventListener("keydown", onGesture, { once: true });
    return () => {
      window.removeEventListener("pointerdown", onGesture);
      window.removeEventListener("keydown", onGesture);
    };
  }, [prefs.enabled, playing, start]);

  useEffect(() => () => void engineRef.current?.close(), []);

  const hasAudio = !!(scene?.music || scene?.beds.length || scene?.weather);
  const placeLabel =
    [...(scene?.beds.map((b) => b.label) ?? []), scene?.weather?.label].filter(Boolean).join(" · ") || "arka plan yok";

  return (
    <AudioSceneContext.Provider value={setScene}>
      {children}
      {hasAudio && (
        <div className="fixed bottom-4 right-4 z-20 flex items-center gap-3 rounded-lg border border-zinc-200 bg-white/95 px-3 py-2 text-xs shadow-sm backdrop-blur">
          {!playing ? (
            <button
              className="btn py-1 text-xs"
              onClick={() => {
                updatePrefs({ enabled: true });
                void start();
              }}
            >
              ♪ Sesi aç
            </button>
          ) : (
            <>
              <label className="flex items-center gap-1" title={scene?.music ? `Müzik: ${scene.music.label}` : "Müzik yok"}>
                ♪
                <input type="range" min={0} max={1} step={0.05} value={prefs.music} disabled={!scene?.music}
                  onChange={(e) => updatePrefs({ music: Number(e.target.value) })} className="w-16" />
              </label>
              <label className="flex items-center gap-1" title={scene?.beds.length ? `Mekân: ${scene.beds.map((b) => b.label).join(" + ")}` : "Bu sahnede mekân sesi yok"}>
                ≋
                <input type="range" min={0} max={1} step={0.05} value={prefs.ambience}
                  onChange={(e) => updatePrefs({ ambience: Number(e.target.value) })} className="w-16" />
              </label>
              <label className="flex items-center gap-1" title={scene?.weather ? `Hava: ${scene.weather.label}` : "Bu sahnede hava sesi yok"}>
                ☂
                <input type="range" min={0} max={1} step={0.05} value={prefs.weather}
                  onChange={(e) => updatePrefs({ weather: Number(e.target.value) })} className="w-16" />
              </label>
              <span className="w-52 truncate text-zinc-500" title={placeLabel}>{placeLabel}</span>
              <button className="btn-secondary py-1 text-xs" onClick={() => updatePrefs({ muted: !prefs.muted })}>
                {prefs.muted ? "Sesi aç" : "Sessiz"}
              </button>
              <button className="text-zinc-400 hover:text-zinc-700" onClick={stop} title="Sesi kapat">✕</button>
            </>
          )}
        </div>
      )}
    </AudioSceneContext.Provider>
  );
}

/** Rendered by each scene page; tells the persistent engine what to play. */
export function SceneAudio(props: SceneTracks) {
  const setScene = useContext(AudioSceneContext);
  const { music, nextMusic, beds, nextBeds, weather, nextWeather } = props;
  const keys = [
    music?.key,
    nextMusic?.key,
    ...beds.map((b) => b.key),
    ...nextBeds.map((b) => b.key),
    weather?.key,
    nextWeather?.key,
  ].join("|");

  useEffect(() => {
    setScene({ music, nextMusic, beds, nextBeds, weather, nextWeather });
    // URLs are re-signed on every render; only the track identities matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setScene, keys]);

  return null;
}
