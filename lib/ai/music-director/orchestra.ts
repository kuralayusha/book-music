import "server-only";
import { MusicIdentity } from "@/lib/ai/schemas";
import { errorMessage } from "@/lib/ai/tracked";
import type { PipelineContext } from "@/lib/pipeline/context";
import { logEvent } from "@/lib/pipeline/context";
import { mergeIdentityDraft, planDurationMs, type DirectorPartials, type SpecialistId } from "./schemas";
import { runSpecialist, type BookDirectorInput } from "./specialists";

const MAX_REVISIONS = 1;

function tryAcceptDraft(
  partials: DirectorPartials,
  input: BookDirectorInput,
): { ok: true; identity: MusicIdentity } | { ok: false; error: string } {
  const draft = mergeIdentityDraft(partials);
  if (!draft) {
    return {
      ok: false,
      error: `missing partials: leitmotif=${!!partials.leitmotif} palette=${!!partials.palette} harmonic=${!!partials.harmonic} composition=${!!partials.composition}`,
    };
  }
  const candidate: MusicIdentity = {
    genre: draft.genre!,
    instrumentation: draft.instrumentation!,
    tempoBpm: draft.tempoBpm!,
    key: draft.key!,
    leitmotif: draft.leitmotif!,
    avoid: draft.avoid ?? [],
    themePrompt: draft.themePrompt!,
    themeNegativePrompt: draft.themeNegativePrompt!,
    themePlan: draft.themePlan!,
    emotionThemes: draft.emotionThemes!,
    literaryNotes: draft.literaryNotes ?? null,
    harmonicNotes: draft.harmonicNotes ?? null,
    magicalAmbiencePrompt: draft.magicalAmbiencePrompt ?? null,
    locationSounds: draft.locationSounds ?? [],
  };
  const parsed = MusicIdentity.safeParse(candidate);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.message.slice(0, 800) };
  }
  const themeMs = planDurationMs(parsed.data.themePlan);
  if (themeMs < 30_000 || themeMs > 60_000) {
    return { ok: false, error: `themePlan duration ${themeMs}ms out of 30–60s band` };
  }
  if (!input.locationsBlock.includes("(none)") && input.locationsBlock.trim()) {
    const needed = [...input.locationsBlock.matchAll(/^- (\S+):/gm)].map((m) => m[1]);
    const got = new Set(parsed.data.locationSounds.map((l) => l.slug));
    const missing = needed.filter((s) => !got.has(s));
    if (missing.length) {
      return { ok: false, error: `missing locationSounds for: ${missing.join(", ")}` };
    }
  }
  return { ok: true, identity: parsed.data };
}

async function must(
  ctx: PipelineContext,
  id: SpecialistId,
  result: { ok: true; summary: string } | { ok: false; error: string },
) {
  await logEvent(ctx, "sound_identity", result.ok ? "info" : "warn", `specialist:${id}`, result);
  if (!result.ok) throw new Error(`${id}: ${result.error}`);
}

function revisionJobs(partials: DirectorPartials): SpecialistId[] {
  const critic = partials.critic;
  if (!critic || critic.pass) return [];
  const areas = new Set(
    critic.issues.filter((i) => i.severity === "block").map((i) => i.area),
  );
  const world =
    areas.has("leitmotif") || areas.has("palette") || areas.has("harmonic") || areas.has("literary");
  const composition =
    world ||
    areas.has("composition") ||
    areas.has("loop") ||
    areas.has("reading_safety") ||
    areas.has("emotion_valence");
  const ambience = areas.has("ambience");
  const jobs: SpecialistId[] = [];
  if (world) jobs.push("world_brief");
  if (composition) jobs.push("composition_planner");
  if (ambience) jobs.push("ambience_sfx_designer");
  return jobs.length ? jobs : ["composition_planner"];
}

/**
 * Fixed DAG (no chef LLM): world brief → composition ∥ SFX → one critic → at most one revision.
 */
export async function runMusicDirectorOrchestra(
  ctx: PipelineContext,
  input: BookDirectorInput,
  onProgress?: (detail: string) => Promise<void>,
): Promise<MusicIdentity> {
  const partials: DirectorPartials = { revisionRound: 0 };
  const started = Date.now();

  try {
    await onProgress?.("Leitmotif, palet ve armoni");
    await must(ctx, "world_brief", await runSpecialist(ctx, "world_brief", input, partials));

    await onProgress?.("Composition plan ve mekân katmanları");
    const [comp, amb] = await Promise.all([
      runSpecialist(ctx, "composition_planner", input, partials),
      runSpecialist(ctx, "ambience_sfx_designer", input, partials),
    ]);
    await must(ctx, "composition_planner", comp);
    await must(ctx, "ambience_sfx_designer", amb);

    await onProgress?.("Critic");
    await must(ctx, "critic", await runSpecialist(ctx, "critic", input, partials));

    const jobs = revisionJobs(partials);
    if (jobs.length && partials.revisionRound < MAX_REVISIONS) {
      partials.revisionRound = 1;
      const notes = partials.critic?.issues.map((i) => `${i.area}: ${i.message}`).join("\n") ?? "";
      await onProgress?.("Tek revizyon");
      if (jobs.includes("world_brief")) {
        await must(ctx, "world_brief", await runSpecialist(ctx, "world_brief", input, partials, notes));
      }
      const after: SpecialistId[] = jobs.filter((id) => id !== "world_brief");
      if (after.length) {
        const results = await Promise.all(after.map((id) => runSpecialist(ctx, id, input, partials, notes)));
        for (let i = 0; i < after.length; i++) await must(ctx, after[i], results[i]);
      }
    }

    const accepted = tryAcceptDraft(partials, input);
    if (!accepted.ok) {
      throw new Error(`Music director DAG did not produce a valid MusicIdentity (${accepted.error})`);
    }
    await logEvent(ctx, "sound_identity", "info", "Ses kimliği kilitlendi (DAG)", {
      criticPass: partials.critic?.pass ?? null,
      revisionRound: partials.revisionRound,
      durationMs: Date.now() - started,
    });
    return accepted.identity;
  } catch (err) {
    const recovered = tryAcceptDraft(partials, input);
    if (recovered.ok) {
      await logEvent(ctx, "sound_identity", "warn", "DAG recovered draft after error", {
        error: errorMessage(err).slice(0, 300),
      });
      return recovered.identity;
    }
    await logEvent(ctx, "sound_identity", "error", "Music director DAG failed", { error: errorMessage(err) });
    throw err;
  }
}
