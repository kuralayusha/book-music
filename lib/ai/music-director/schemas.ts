import "server-only";
import { z } from "zod";
import { EMOTION_THEME_KEYS } from "@/lib/ai/emotions";
import {
  isIrritatingAmbiencePrompt,
  sanitizeLocationSounds,
  sanitizeMagicalAmbiencePrompt,
  SFX_PROMPT_BODY_MAX,
} from "@/lib/ai/ambience";
import { CompositionPlanSchema, LocationSound, MusicIdentity } from "@/lib/ai/schemas";

export const LiteraryBrief = z.object({
  atmosphere: z.string(),
  archetypes: z.array(z.string()).max(12),
  emotionalArc: z.string(),
  readingMood: z.string().describe("How the underscore should feel under calm reading"),
  notes: z.string(),
});
export type LiteraryBrief = z.infer<typeof LiteraryBrief>;

export const LeitmotifBrief = z.object({
  leitmotif: z.string(),
  contour: z.string().describe("Melodic shape in plain English"),
  howItReturns: z.string(),
});
export type LeitmotifBrief = z.infer<typeof LeitmotifBrief>;

export const PaletteBrief = z.object({
  genre: z.string(),
  instrumentation: z.array(z.string()).min(3).max(6),
  tempoBpm: z.number().int().min(50).max(110),
  avoid: z.array(z.string()),
  eraFit: z.string(),
});
export type PaletteBrief = z.infer<typeof PaletteBrief>;

export const HarmonicBrief = z.object({
  key: z.string(),
  modalNotes: z.string(),
  emotionHarmony: z.object({
    joy: z.string(),
    sadness: z.string(),
    excitement_bright: z.string(),
    excitement_dark: z.string(),
    fear: z.string(),
  }),
  notes: z.string(),
});
export type HarmonicBrief = z.infer<typeof HarmonicBrief>;

/** One Sonnet call: leitmotif + palette + harmony (replaces three specialist hops). */
export const WorldBrief = z.object({
  leitmotif: z.string(),
  contour: z.string().describe("Melodic shape in plain English"),
  howItReturns: z.string(),
  genre: z.string(),
  instrumentation: z.array(z.string()).min(3).max(6),
  tempoBpm: z.number().int().min(50).max(110),
  key: z.string(),
  avoid: z.array(z.string()),
  eraFit: z.string(),
  modalNotes: z.string(),
  emotionHarmony: z.object({
    joy: z.string(),
    sadness: z.string(),
    excitement_bright: z.string(),
    excitement_dark: z.string(),
    fear: z.string(),
  }),
  notes: z.string().describe("Short palette/harmony notes; do not retell the plot"),
});
export type WorldBrief = z.infer<typeof WorldBrief>;

export const CompositionBrief = z.object({
  themePrompt: z.string(),
  themeNegativePrompt: z.string(),
  themePlan: CompositionPlanSchema,
  emotionThemes: z
    .array(
      z.object({
        emotion: z.enum(EMOTION_THEME_KEYS),
        prompt: z.string(),
        negativePrompt: z.string(),
        plan: CompositionPlanSchema,
      }),
    )
    .length(EMOTION_THEME_KEYS.length),
});
export type CompositionBrief = z.infer<typeof CompositionBrief>;

export const AmbienceBrief = z.object({
  magicalAmbiencePrompt: z
    .string()
    .max(SFX_PROMPT_BODY_MAX)
    .nullable()
    .refine((s) => s == null || !isIrritatingAmbiencePrompt(s), {
      message: "Magical bed must not be a chore/appliance/alarm/event sound",
    }),
  locationSounds: z.array(LocationSound),
});
export type AmbienceBrief = z.infer<typeof AmbienceBrief>;

export const CriticReport = z.object({
  pass: z.boolean(),
  issues: z.array(
    z.object({
      area: z.enum([
        "literary",
        "leitmotif",
        "palette",
        "harmonic",
        "composition",
        "ambience",
        "loop",
        "reading_safety",
        "emotion_valence",
      ]),
      severity: z.enum(["block", "warn"]),
      message: z.string(),
    }),
  ),
  summary: z.string(),
});
export type CriticReport = z.infer<typeof CriticReport>;

export type DirectorPartials = {
  literary?: LiteraryBrief;
  leitmotif?: LeitmotifBrief;
  palette?: PaletteBrief;
  harmonic?: HarmonicBrief;
  composition?: CompositionBrief;
  ambience?: AmbienceBrief;
  critic?: CriticReport;
  revisionRound: number;
  finalized?: MusicIdentity;
};

export function mergeIdentityDraft(p: DirectorPartials): Partial<MusicIdentity> | null {
  if (!p.composition || !p.palette || !p.leitmotif || !p.harmonic) return null;
  return {
    genre: p.palette.genre,
    instrumentation: p.palette.instrumentation,
    tempoBpm: p.palette.tempoBpm,
    key: p.harmonic.key,
    leitmotif: p.leitmotif.leitmotif,
    avoid: p.palette.avoid,
    themePrompt: p.composition.themePrompt,
    themeNegativePrompt: p.composition.themeNegativePrompt,
    themePlan: p.composition.themePlan,
    emotionThemes: p.composition.emotionThemes,
    literaryNotes: p.literary?.notes ?? p.literary?.atmosphere ?? null,
    harmonicNotes: p.harmonic.notes,
    magicalAmbiencePrompt: sanitizeMagicalAmbiencePrompt(p.ambience?.magicalAmbiencePrompt),
    locationSounds: sanitizeLocationSounds(p.ambience?.locationSounds ?? []),
  };
}

export function planDurationMs(plan: { chunks: { durationMs: number }[] }) {
  return plan.chunks.reduce((n, c) => n + c.durationMs, 0);
}

export const SPECIALIST_IDS = [
  "world_brief",
  "composition_planner",
  "ambience_sfx_designer",
  "critic",
] as const;
export type SpecialistId = (typeof SPECIALIST_IDS)[number];
