import "server-only";
import { z } from "zod";
import { models } from "@/lib/ai/models";
import { SOUND_IDENTITY_SYSTEM } from "@/lib/ai/prompts";
import { trackedGenerateObject } from "@/lib/ai/tracked";
import type { PipelineContext } from "@/lib/pipeline/context";
import {
  AmbienceBrief,
  CompositionBrief,
  CriticReport,
  HarmonicBrief,
  LeitmotifBrief,
  LiteraryBrief,
  PaletteBrief,
  type DirectorPartials,
  type SpecialistId,
} from "./schemas";

const BASE = `${SOUND_IDENTITY_SYSTEM}

You are one specialist on a music-director team. Return only your specialty fields. Stay concrete and English for musical/SFX fields.`;

export type BookDirectorInput = {
  title: string;
  author: string | null;
  profileJson: string;
  sceneCount: number;
  bedsSummary: string;
  weatherSummary: string;
  locationsBlock: string;
  sfxPromptMax: number;
};

function bookContext(input: BookDirectorInput) {
  return [
    `Title: ${input.title}${input.author ? ` by ${input.author}` : ""}`,
    `BOOK PROFILE:\n${input.profileJson}`,
    `SCENES: ${input.sceneCount}`,
    `SCENE FALLBACK CATALOG BEDS: ${input.bedsSummary || "none"}`,
    `WEATHER HEARD: ${input.weatherSummary || "none"}`,
    `LOCATIONS NEEDING AI AMBIENT LAYERS:\n${input.locationsBlock}`,
    `SFX prompt max chars: ${input.sfxPromptMax}`,
  ].join("\n\n");
}

function partialContext(partials: DirectorPartials) {
  const bits: string[] = [];
  if (partials.literary) bits.push(`LITERARY:\n${JSON.stringify(partials.literary)}`);
  if (partials.leitmotif) bits.push(`LEITMOTIF:\n${JSON.stringify(partials.leitmotif)}`);
  if (partials.palette) bits.push(`PALETTE:\n${JSON.stringify(partials.palette)}`);
  if (partials.harmonic) bits.push(`HARMONIC:\n${JSON.stringify(partials.harmonic)}`);
  if (partials.composition) bits.push(`COMPOSITION (summary):\n${JSON.stringify({
    themePrompt: partials.composition.themePrompt,
    themeNegativePrompt: partials.composition.themeNegativePrompt,
    themePlanMs: partials.composition.themePlan.chunks.reduce((n, c) => n + c.durationMs, 0),
    emotions: partials.composition.emotionThemes.map((e) => e.emotion),
  })}`);
  if (partials.ambience) bits.push(`AMBIENCE:\n${JSON.stringify(partials.ambience)}`);
  if (partials.critic) bits.push(`LAST CRITIC:\n${JSON.stringify(partials.critic)}`);
  return bits.length ? `\n\nCURRENT PARTIALS:\n${bits.join("\n\n")}` : "";
}

export async function runSpecialist(
  ctx: PipelineContext,
  id: SpecialistId,
  input: BookDirectorInput,
  partials: DirectorPartials,
  revisionNotes?: string,
): Promise<{ ok: true; summary: string } | { ok: false; error: string }> {
  const ctxText = bookContext(input) + partialContext(partials);
  const rev = revisionNotes ? `\n\nREVISION NOTES FROM SUPERVISOR/CRITIC:\n${revisionNotes}` : "";

  try {
    switch (id) {
      case "literary_analyst": {
        const out = await trackedGenerateObject({
          ctx,
          step: "sound_identity",
          model: models.sceneAnalysis,
          schema: LiteraryBrief,
          system: `${BASE}\nSpecialty: LiteraryAnalyst — atmosphere, archetypes, emotional arc for the soundtrack.`,
          prompt: `${ctxText}${rev}\n\nProduce the literary brief for this book's reading soundtrack.`,
          meta: { specialist: id },
        });
        partials.literary = out;
        return { ok: true, summary: out.notes.slice(0, 240) };
      }
      case "leitmotif_designer": {
        const out = await trackedGenerateObject({
          ctx,
          step: "sound_identity",
          model: models.musicDirector,
          schema: LeitmotifBrief,
          system: `${BASE}\nSpecialty: LeitmotifDesigner — one short memorable melodic/harmonic signature for the whole book.`,
          prompt: `${ctxText}${rev}\n\nDesign the single leitmotif family.`,
          meta: { specialist: id },
        });
        partials.leitmotif = out;
        return { ok: true, summary: out.leitmotif.slice(0, 240) };
      }
      case "palette_orchestrator": {
        const out = await trackedGenerateObject({
          ctx,
          step: "sound_identity",
          model: models.musicDirector,
          schema: PaletteBrief,
          system: `${BASE}\nSpecialty: PaletteOrchestrator — era-fitting instruments, genre, tempo, avoid list.`,
          prompt: `${ctxText}${rev}\n\nChoose the instrumentation and palette.`,
          meta: { specialist: id },
        });
        partials.palette = out;
        return { ok: true, summary: `${out.genre} @ ${out.tempoBpm} BPM` };
      }
      case "harmonic_mapper": {
        const out = await trackedGenerateObject({
          ctx,
          step: "sound_identity",
          model: models.musicDirector,
          schema: HarmonicBrief,
          system: `${BASE}\nSpecialty: HarmonicMapper — key/mode and how each emotion colour maps harmonically while staying one family.`,
          prompt: `${ctxText}${rev}\n\nMap harmony for base theme and five emotions.`,
          meta: { specialist: id },
        });
        partials.harmonic = out;
        return { ok: true, summary: `${out.key}: ${out.notes.slice(0, 180)}` };
      }
      case "composition_planner": {
        if (!partials.leitmotif || !partials.palette || !partials.harmonic) {
          return { ok: false, error: "composition_planner needs leitmotif, palette and harmonic first" };
        }
        const out = await trackedGenerateObject({
          ctx,
          step: "sound_identity",
          model: models.musicDirector,
          schema: CompositionBrief,
          system: `${BASE}\nSpecialty: CompositionPlanner — themePrompt/negatives + themePlan (~45s) + five emotion prompts/plans. First chunk ≥6–7 positiveStyles. No fade-in/out. Instrumental via styles.`,
          prompt: `${ctxText}${rev}\n\nWrite the full composition brief and ElevenLabs composition plans.`,
          meta: { specialist: id },
        });
        partials.composition = out;
        return {
          ok: true,
          summary: `theme ${out.themePlan.chunks.length} chunks; emotions ${out.emotionThemes.map((e) => e.emotion).join(",")}`,
        };
      }
      case "ambience_sfx_designer": {
        const out = await trackedGenerateObject({
          ctx,
          step: "sound_identity",
          model: models.sceneAnalysis,
          schema: AmbienceBrief,
          system: `${BASE}\nSpecialty: AmbienceSFXDesigner — 1–3 continuous English SFX prompts per listed location + optional magical bed. No catalog keys.`,
          prompt: `${ctxText}${rev}\n\nFor each listed location invent layers; return empty locationSounds only if the list says (none).`,
          meta: { specialist: id },
        });
        partials.ambience = out;
        return {
          ok: true,
          summary: `${out.locationSounds.length} places; magical=${out.magicalAmbiencePrompt ? "yes" : "no"}`,
        };
      }
      case "critic": {
        const out = await trackedGenerateObject({
          ctx,
          step: "sound_identity",
          model: models.musicDirector,
          schema: CriticReport,
          system: `${BASE}\nSpecialty: Critic — block if silent/fade intro-outro, drums/drops/vocals, era clashes, missing emotion valence naming, missing/weak composition plans, non-loopable end, SFX that are music/speech/weather one-shots, or emotion plans that abandon the leitmotif.`,
          prompt: `${ctxText}${rev}\n\nCritique the current partials. pass=true only if production-ready.`,
          meta: { specialist: id },
        });
        partials.critic = out;
        return {
          ok: true,
          summary: `${out.pass ? "PASS" : "FAIL"} — ${out.summary.slice(0, 200)}`,
        };
      }
      default:
        return { ok: false, error: `unknown specialist ${id}` };
    }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export const RevisionTarget = z.enum([
  "literary_analyst",
  "leitmotif_designer",
  "palette_orchestrator",
  "harmonic_mapper",
  "composition_planner",
  "ambience_sfx_designer",
]);
