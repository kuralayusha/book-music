import type { PipelineContext } from "./context";

export const PIPELINES = {
  text: ["parse", "paragraphs", "integrity", "hyphens", "chapters", "profile", "scenes", "locations"],
  audio: ["sound_identity", "theme", "emotion_themes", "ambience"],
  characters: ["characters"],
} as const;

export type RunKind = keyof typeof PIPELINES;
export type StepName = (typeof PIPELINES)[RunKind][number];
export type StepOf<K extends RunKind> = (typeof PIPELINES)[K][number];

/** Steps that do not invalidate later already-finished steps when inserted into an existing book. */
export const INDEPENDENT_TEXT_STEPS = new Set<StepName>(["hyphens", "chapters"]);

/** After sound_identity these audio steps share no data dependency and run concurrently. */
export const AUDIO_PARALLEL_STEPS = ["theme", "emotion_themes", "ambience"] as const;

export function groupPipelineSteps(kind: RunKind, steps: readonly StepName[]): StepName[][] {
  if (kind !== "audio") return steps.map((s) => [s]);
  const parallel = new Set<string>(AUDIO_PARALLEL_STEPS);
  const groups: StepName[][] = [];
  let buf: StepName[] = [];
  for (const step of steps) {
    if (parallel.has(step)) buf.push(step);
    else {
      if (buf.length) {
        groups.push(buf);
        buf = [];
      }
      groups.push([step]);
    }
  }
  if (buf.length) groups.push(buf);
  return groups;
}

export const STEP_LABELS: Record<StepName, string> = {
  parse: "Dosya okunuyor",
  paragraphs: "Paragraflara ayrılıyor",
  integrity: "Metin bütünlüğü kontrolü",
  hyphens: "Satır sonu tireleri birleştiriliyor",
  chapters: "Bölümler işaretleniyor",
  profile: "Kitap profili ve ana mekânlar",
  scenes: "Sahneler ve mekânlar çıkarılıyor",
  locations: "Mekânlar kaydediliyor",
  characters: "Karakterler çıkarılıyor",
  sound_identity: "Müzik brifi ve mekân katmanları tasarlanıyor",
  theme: "Ana tema üretiliyor",
  emotion_themes: "Duygu temaları üretiliyor",
  ambience: "Katalog ve hava sesleri hazırlanıyor",
};

/** What the user sees while a step is running. */
export const STEP_FRIENDLY: Record<StepName, string> = {
  parse: "Kitabın metni çıkarılıyor",
  paragraphs: "Metin paragraflara ayrılıyor",
  integrity: "Hiçbir cümlenin kaybolmadığı kontrol ediliyor",
  hyphens: "PDF/OCR satır kırılması olan kelimeler birleştiriliyor",
  chapters: "Bölüm başlangıçları metinden okunup chunk'lara yazılıyor",
  profile: "Kitabın dünyası ve sık geçen mekânları anlaşılıyor",
  scenes: "Kitap sahnelere bölünüyor, her sahnenin mekânı ve havası okunuyor",
  locations: "Mekânların kitapta ne kadar yer tuttuğu hesaplanıyor",
  characters: "Kitaptaki karakterler ve bildikleri sahneler çıkarılıyor",
  sound_identity: "Leitmotif, composition plan ve mekân katmanları yazılıyor",
  theme: "Kitabın ana teması ElevenLabs composition plan ile besteleniyor",
  emotion_themes: "Leitmotif yeniden düzenleniyor: duygular ilk ölçümden ayrı bir aranjman, ana temanın kopyası değil",
  ambience: "Katalog ve hava sesleri ElevenLabs SFX ile hazırlanıyor",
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
