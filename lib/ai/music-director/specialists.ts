import "server-only";
import { models } from "@/lib/ai/models";
import { SOUND_IDENTITY_SYSTEM } from "@/lib/ai/prompts";
import { trackedGenerateObject } from "@/lib/ai/tracked";
import type { PipelineContext } from "@/lib/pipeline/context";
import {
  AmbienceBrief,
  CompositionBrief,
  CriticReport,
  WorldBrief,
  type DirectorPartials,
  type SpecialistId,
} from "./schemas";

const BASE = `${SOUND_IDENTITY_SYSTEM}

You are one specialist on a music-director team. Return only your specialty fields. Stay concrete and English for musical/SFX fields. The book profile is already the literary brief — do not retell the plot.`;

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
  if (partials.leitmotif) bits.push(`LEITMOTIF:\n${JSON.stringify(partials.leitmotif)}`);
  if (partials.palette) bits.push(`PALETTE:\n${JSON.stringify(partials.palette)}`);
  if (partials.harmonic) bits.push(`HARMONIC:\n${JSON.stringify(partials.harmonic)}`);
  if (partials.composition) {
    bits.push(
      `COMPOSITION (summary):\n${JSON.stringify({
        themePrompt: partials.composition.themePrompt,
        themeNegativePrompt: partials.composition.themeNegativePrompt,
        themePlanMs: partials.composition.themePlan.chunks.reduce((n, c) => n + c.durationMs, 0),
        emotions: partials.composition.emotionThemes.map((e) => e.emotion),
      })}`,
    );
  }
  if (partials.ambience) bits.push(`AMBIENCE:\n${JSON.stringify(partials.ambience)}`);
  if (partials.critic) bits.push(`LAST CRITIC:\n${JSON.stringify(partials.critic)}`);
  return bits.length ? `\n\nCURRENT PARTIALS:\n${bits.join("\n\n")}` : "";
}

function applyWorldBrief(partials: DirectorPartials, out: WorldBrief) {
  partials.leitmotif = {
    leitmotif: out.leitmotif,
    contour: out.contour,
    howItReturns: out.howItReturns,
  };
  partials.palette = {
    genre: out.genre,
    instrumentation: out.instrumentation,
    tempoBpm: out.tempoBpm,
    avoid: out.avoid,
    eraFit: out.eraFit,
  };
  partials.harmonic = {
    key: out.key,
    modalNotes: out.modalNotes,
    emotionHarmony: out.emotionHarmony,
    notes: out.notes,
  };
  partials.literary = {
    atmosphere: out.notes,
    archetypes: [],
    emotionalArc: "",
    readingMood: out.notes,
    notes: out.notes,
  };
}

export async function runSpecialist(
  ctx: PipelineContext,
  id: SpecialistId,
  input: BookDirectorInput,
  partials: DirectorPartials,
  revisionNotes?: string,
): Promise<{ ok: true; summary: string } | { ok: false; error: string }> {
  const ctxText = bookContext(input) + partialContext(partials);
  const rev = revisionNotes ? `\n\nREVISION NOTES FROM CRITIC:\n${revisionNotes}` : "";

  try {
    switch (id) {
      case "world_brief": {
        const out = await trackedGenerateObject({
          ctx,
          step: "sound_identity",
          model: models.musicDirector,
          schema: WorldBrief,
          system: `${BASE}\nSpecialty: WorldBrief — one leitmotif family, era-fitting palette, key/mode, and how each emotion colour maps. Use the given book profile; do not rewrite the story.`,
          prompt: `${ctxText}${rev}\n\nDesign leitmotif, instrumentation, tempo, key and emotion harmony in one brief.`,
          meta: { specialist: id },
        });
        applyWorldBrief(partials, out);
        return { ok: true, summary: `${out.genre} @ ${out.tempoBpm} BPM · ${out.key}` };
      }
      case "composition_planner": {
        if (!partials.leitmotif || !partials.palette || !partials.harmonic) {
          return { ok: false, error: "composition_planner needs world_brief first" };
        }
        const out = await trackedGenerateObject({
          ctx,
          step: "sound_identity",
          model: models.musicDirector,
          schema: CompositionBrief,
          system: `${BASE}\nSpecialty: CompositionPlanner — themePrompt/negatives + themePlan (~45s) + five emotion prompts/plans. Chunk text MUST be "[Label]\\n{instrumental}" only. Emotion plans are rewritten arrangements (pulse/lead/density from bar 1), not a late tint of the calm theme. End of the calm theme must join the start for looping (no fade-out).`,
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
          system: `${BASE}\nSpecialty: AmbienceSFXDesigner — 1–3 always-on English SFX beds per listed location + optional magical bed. Film-mixer dialogue test: no vacuum/appliances/alarms/TV/chores. Homes: one soft exterior-safe hush. No catalog keys.`,
          prompt: `${ctxText}${rev}\n\nFor each listed location invent layers that can loop under quiet dialogue; return empty locationSounds only if the list says (none).`,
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
          system: `${BASE}\nSpecialty: Critic — block if silent/fade intro-outro, drums/drops/vocals, ANY chunk.text that is a sentence (must be [Label] plus {instrumental} only), era clashes, missing emotion valence naming, weak loop join, missing plans, emotion plans that sound like the calm theme, SFX that are music/speech/weather one-shots, or SFX that are chores/appliances/alarms/TV (vacuum, blender, doorbell, barking) which would hijack quiet dialogue.`,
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
