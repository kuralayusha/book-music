import type { StepOf } from "@/lib/pipeline/types";
import { EMOTION_THEME_KEYS } from "@/lib/ai/emotions";

export type AudioStep = StepOf<"audio">;
export type AudioTarget = "all" | "theme" | "emotions" | "ambience";
export type PromptMode = "reuse" | "redesign";

type IdentityLike = {
  themePlan?: { chunks?: unknown[] } | null;
  emotionThemes?: { emotion: string; plan?: { chunks?: unknown[] } | null }[] | null;
} | null;

export const AUDIO_TARGETS: { id: AudioTarget; label: string; detail: string }[] = [
  {
    id: "all",
    label: "Her şeyi üret",
    detail: "Ana tema, duygu müzikleri ve arka plan / ortam sesleri.",
  },
  {
    id: "theme",
    label: "Ana tema",
    detail: "Ana tema (45 sn composition plan). Duygu ve arka plana dokunulmaz.",
  },
  {
    id: "emotions",
    label: "Duygu müzikleri",
    detail: "Mutluluk, üzüntü, heyecan (+/−) ve korku varyantları (45 sn).",
  },
  {
    id: "ambience",
    label: "Arka plan / ortam sesleri",
    detail: "Mekân katmanları, katalog ve hava yatakları.",
  },
];

/** `null` = full audio pipeline including the orchestra. */
export function audioOnlyParam(target: AudioTarget, mode: PromptMode): string | null {
  const redesign = mode === "redesign";
  switch (target) {
    case "all":
      return redesign ? null : "theme,emotion_themes,ambience";
    case "theme":
      return redesign ? "sound_identity,theme" : "theme";
    case "emotions":
      return redesign ? "sound_identity,emotion_themes" : "emotion_themes";
    case "ambience":
      return redesign ? "sound_identity,ambience" : "ambience";
  }
}

export function canReusePrompts(target: AudioTarget, identity: IdentityLike): boolean {
  if (target === "ambience") return true;
  if (!identity) return false;
  if (target === "theme" || target === "all") {
    if (!identity.themePlan?.chunks?.length) return false;
  }
  if (target === "emotions" || target === "all") {
    const byEmotion = new Map((identity.emotionThemes ?? []).map((e) => [e.emotion, e]));
    if (!EMOTION_THEME_KEYS.every((k) => byEmotion.get(k)?.plan?.chunks?.length)) return false;
  }
  return true;
}

export function reuseBlockedReason(only: AudioStep[] | null, identity: IdentityLike): string | null {
  if (!only || only.includes("sound_identity")) return null;
  if (only.includes("theme") && !identity?.themePlan?.chunks?.length) {
    return "Ana tema planı yok; promptları baştan oluşturmayı seç.";
  }
  if (only.includes("emotion_themes")) {
    const byEmotion = new Map((identity?.emotionThemes ?? []).map((e) => [e.emotion, e]));
    if (!EMOTION_THEME_KEYS.every((k) => byEmotion.get(k)?.plan?.chunks?.length)) {
      return "Duygu planları eksik; promptları baştan oluşturmayı seç.";
    }
  }
  return null;
}

export function audioOnlySteps(target: AudioTarget, mode: PromptMode): AudioStep[] | null {
  const value = audioOnlyParam(target, mode);
  if (!value) return null;
  return value.split(",") as AudioStep[];
}
