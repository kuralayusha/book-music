import type { PipelineContext } from "./context";

export const PIPELINES = {
  text: ["parse", "paragraphs", "integrity", "profile", "scenes", "locations"],
  audio: ["sound_identity", "theme", "emotion_themes", "ambience"],
} as const;

export type RunKind = keyof typeof PIPELINES;
export type StepName = (typeof PIPELINES)[RunKind][number];
export type StepOf<K extends RunKind> = (typeof PIPELINES)[K][number];

export const STEP_LABELS: Record<StepName, string> = {
  parse: "Dosya okunuyor",
  paragraphs: "Paragraflara ayrılıyor",
  integrity: "Metin bütünlüğü kontrolü",
  profile: "Kitap profili ve ana mekânlar",
  scenes: "Sahneler ve mekânlar çıkarılıyor",
  locations: "Mekânlar kaydediliyor",
  sound_identity: "Müzik ve mekân katmanları tasarlanıyor",
  theme: "Ana tema üretiliyor",
  emotion_themes: "Duygu temaları üretiliyor",
  ambience: "Katalog ve hava sesleri hazırlanıyor",
};

/** What the user sees while a step is running. */
export const STEP_FRIENDLY: Record<StepName, string> = {
  parse: "Kitabın metni çıkarılıyor",
  paragraphs: "Metin paragraflara ayrılıyor",
  integrity: "Hiçbir cümlenin kaybolmadığı kontrol ediliyor",
  profile: "Kitabın dünyası ve sık geçen mekânları anlaşılıyor",
  scenes: "Kitap sahnelere bölünüyor, her sahnenin mekânı ve havası okunuyor",
  locations: "Mekânların kitapta ne kadar yer tuttuğu hesaplanıyor",
  sound_identity: "Ana tema ve her mekânın katalog katmanları seçiliyor",
  theme: "Kitabın ana teması besteleniyor",
  emotion_themes: "Leitmotifin mutluluk, üzüntü, heyecan (+/−) ve korku varyantları besteleniyor",
  ambience: "Katalog ve hava sesleri hazırlanıyor",
};

export type StepHelpers = {
  progress: (value: number, detail?: string) => Promise<void>;
  deadline: number;
};

export type StepFn = (ctx: PipelineContext, helpers: StepHelpers) => Promise<void>;

export class TimeBudgetError extends Error {
  constructor() {
    super("Süre dilimi doldu; adım kaldığı yerden sürecek.");
    this.name = "TimeBudgetError";
  }
}

export function checkDeadline(deadline: number) {
  if (Date.now() > deadline) throw new TimeBudgetError();
}
