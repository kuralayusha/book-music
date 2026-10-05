import "server-only";
import { stepCountIs, tool, ToolLoopAgent } from "ai";
import { z } from "zod";
import { models } from "@/lib/ai/models";
import { MUSIC_DIRECTOR_ORCHESTRA_SYSTEM } from "@/lib/ai/prompts";
import { MusicIdentity } from "@/lib/ai/schemas";
import { errorMessage, openCallRow, updateCallRow } from "@/lib/ai/tracked";
import type { PipelineContext } from "@/lib/pipeline/context";
import { logEvent } from "@/lib/pipeline/context";
import { mergeIdentityDraft, planDurationMs, type DirectorPartials, type SpecialistId } from "./schemas";
import { RevisionTarget, runSpecialist, type BookDirectorInput } from "./specialists";

const MAX_REVISIONS = 2;

export async function runMusicDirectorOrchestra(
  ctx: PipelineContext,
  input: BookDirectorInput,
  onProgress?: (detail: string) => Promise<void>,
): Promise<MusicIdentity> {
  const partials: DirectorPartials = { revisionRound: 0 };

  const tools = {
    run_specialist: tool({
      description: "Run one specialist agent and merge its output into the shared brief.",
      inputSchema: z.object({
        specialist: z.enum([
          "literary_analyst",
          "leitmotif_designer",
          "palette_orchestrator",
          "harmonic_mapper",
          "composition_planner",
          "ambience_sfx_designer",
          "critic",
        ]),
        notes: z.string().optional().describe("Optional focus notes for this specialist"),
      }),
      execute: async ({ specialist, notes }) => {
        await onProgress?.(`${specialist} çalışıyor`);
        const result = await runSpecialist(ctx, specialist as SpecialistId, input, partials, notes);
        await logEvent(ctx, "sound_identity", result.ok ? "info" : "warn", `specialist:${specialist}`, result);
        return result;
      },
    }),
    request_revision: tool({
      description: "Ask a specialist to revise after critic feedback (max 2 revision rounds).",
      inputSchema: z.object({
        specialist: RevisionTarget,
        notes: z.string().describe("Concrete revision instructions from critic/supervisor"),
      }),
      execute: async ({ specialist, notes }) => {
        if (partials.revisionRound >= MAX_REVISIONS) {
          return { ok: false as const, error: `revision limit ${MAX_REVISIONS} reached` };
        }
        partials.revisionRound += 1;
        await onProgress?.(`${specialist} revizyon ${partials.revisionRound}`);
        const result = await runSpecialist(ctx, specialist, input, partials, notes);
        await logEvent(ctx, "sound_identity", "info", `revision:${specialist}`, {
          round: partials.revisionRound,
          result,
        });
        return { ...result, revisionRound: partials.revisionRound };
      },
    }),
    merge_partial: tool({
      description: "Preview the merged MusicIdentity draft from current partials (does not finalize).",
      inputSchema: z.object({}),
      execute: async () => {
        const draft = mergeIdentityDraft(partials);
        if (!draft) {
          return {
            ok: false as const,
            missing: {
              leitmotif: !partials.leitmotif,
              palette: !partials.palette,
              harmonic: !partials.harmonic,
              composition: !partials.composition,
              ambience: !partials.ambience,
            },
          };
        }
        const themeMs = draft.themePlan ? planDurationMs(draft.themePlan) : 0;
        return {
          ok: true as const,
          themeMs,
          emotions: draft.emotionThemes?.map((e) => e.emotion) ?? [],
          locations: draft.locationSounds?.length ?? 0,
          criticPass: partials.critic?.pass ?? null,
        };
      },
    }),
    finalize_identity: tool({
      description: "Validate and lock the final MusicIdentity. Call only when ready.",
      inputSchema: z.object({
        identity: MusicIdentity,
      }),
      execute: async ({ identity }) => {
        const parsed = MusicIdentity.safeParse(identity);
        if (!parsed.success) {
          return { ok: false as const, error: parsed.error.message.slice(0, 800) };
        }
        const themeMs = planDurationMs(parsed.data.themePlan);
        if (themeMs < 30_000 || themeMs > 60_000) {
          return {
            ok: false as const,
            error: `themePlan duration ${themeMs}ms out of 30–60s band`,
          };
        }
        if (!input.locationsBlock.includes("(none)") && input.locationsBlock.trim()) {
          const needed = [...input.locationsBlock.matchAll(/^- (\S+):/gm)].map((m) => m[1]);
          const got = new Set(parsed.data.locationSounds.map((l) => l.slug));
          const missing = needed.filter((s) => !got.has(s));
          if (missing.length) {
            return { ok: false as const, error: `missing locationSounds for: ${missing.join(", ")}` };
          }
        }
        partials.finalized = parsed.data;
        await onProgress?.("Ses kimliği kilitlendi");
        return { ok: true as const, genre: parsed.data.genre, leitmotif: parsed.data.leitmotif };
      },
    }),
  };

  const agent = new ToolLoopAgent({
    id: "music-director-orchestra",
    model: models.musicDirector,
    instructions: MUSIC_DIRECTOR_ORCHESTRA_SYSTEM,
    tools,
    stopWhen: [stepCountIs(28)],
  });

  const started = Date.now();
  const callId = await openCallRow(
    { ctx, step: "sound_identity", model: models.musicDirector, meta: { kind: "music_director_orchestra" } },
    "generateText",
    1,
    input.profileJson.length,
  );
  try {
    await onProgress?.("Orkestra şefi başlıyor");
    const result = await agent.generate({
      prompt: [
        bookContextForAgent(input),
        "",
        "Run specialists via tools, criticise, revise if needed, then call finalize_identity with the complete MusicIdentity.",
      ].join("\n"),
    });

    await updateCallRow(callId, {
      status: "success",
      input_tokens: result.usage.inputTokens ?? null,
      output_tokens: result.usage.outputTokens ?? null,
      total_tokens: result.usage.totalTokens ?? null,
      finish_reason: result.finishReason,
      duration_ms: Date.now() - started,
      finished_at: new Date().toISOString(),
      meta: { kind: "music_director_orchestra", steps: result.steps?.length ?? null },
    });

    if (partials.finalized) return partials.finalized;

    const draft = mergeIdentityDraft(partials);
    if (draft) {
      const candidate = {
        ...draft,
        magicalAmbiencePrompt: draft.magicalAmbiencePrompt ?? null,
        locationSounds: draft.locationSounds ?? [],
      };
      const parsed = MusicIdentity.safeParse(candidate);
      if (parsed.success) return parsed.data;
      await logEvent(ctx, "sound_identity", "warn", "Draft failed MusicIdentity parse", {
        error: parsed.error.message.slice(0, 500),
      });
    }
    throw new Error("Music director orchestra did not finalize a valid MusicIdentity");
  } catch (err) {
    await updateCallRow(callId, {
      status: "error",
      error: errorMessage(err),
      duration_ms: Date.now() - started,
      finished_at: new Date().toISOString(),
    });
    await logEvent(ctx, "sound_identity", "error", "Orchestra failed", { error: errorMessage(err) });
    throw err;
  }
}

function bookContextForAgent(input: BookDirectorInput) {
  return [
    `Title: ${input.title}${input.author ? ` by ${input.author}` : ""}`,
    `BOOK PROFILE:\n${input.profileJson}`,
    `SCENES: ${input.sceneCount}`,
    `SCENE FALLBACK CATALOG BEDS: ${input.bedsSummary || "none"}`,
    `WEATHER HEARD: ${input.weatherSummary || "none"}`,
    `LOCATIONS NEEDING AI AMBIENT LAYERS:\n${input.locationsBlock}`,
    `For each location invent 1–3 short English continuous SFX prompts (under ${input.sfxPromptMax} chars each) from THIS book's world. Do not use catalog key names.`,
  ].join("\n\n");
}
