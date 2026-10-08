import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { flushCostLookups } from "@/lib/ai/tracked";
import type { AudioMusicBackend, AudioSfxBackend } from "@/lib/audio/types";
import { logEvent, type PipelineContext } from "./context";
import { updateBook } from "./data";
import { INDEPENDENT_TEXT_STEPS, PIPELINES, TimeBudgetError, type RunKind, type StepFn, type StepName } from "./types";
import { parseStep } from "./steps/parse";
import { paragraphsStep } from "./steps/paragraphs";
import { integrityStep } from "./steps/integrity";
import { hyphensStep } from "./steps/hyphens";
import { chaptersStep } from "./steps/chapters";
import { profileStep } from "./steps/profile";
import { scenesStep } from "./steps/scenes";
import { locationsStep } from "./steps/locations";
import { soundIdentityStep } from "./steps/sound-identity";
import { themeStep } from "./steps/theme";
import { emotionThemesStep } from "./steps/emotion-themes";
import { ambienceStep } from "./steps/ambience";
import { charactersStep } from "./steps/characters";

const STEPS: Record<StepName, StepFn> = {
  parse: parseStep,
  paragraphs: paragraphsStep,
  integrity: integrityStep,
  hyphens: hyphensStep,
  chapters: chaptersStep,
  profile: profileStep,
  scenes: scenesStep,
  locations: locationsStep,
  characters: charactersStep,
  sound_identity: soundIdentityStep,
  theme: themeStep,
  emotion_themes: emotionThemesStep,
  ambience: ambienceStep,
};

/** Workflow runs survive restarts, so only a run silent for this long counts as dead. */
const STALE_RUN_MS = 2 * 60 * 60 * 1000;
/**
 * One workflow step slice. On Vercel a function lives at most 300 s, so a
 * long step returns early and the workflow calls it again; locally there is
 * no limit unless PIPELINE_SLICE_MS is set (used to test resuming).
 */
const SLICE_MS = Number(process.env.PIPELINE_SLICE_MS) || (process.env.VERCEL ? 240_000 : 0);

export type RunOptions = {
  kind: RunKind;
  /** Text runs only: wipe derived data and start over. */
  reset?: boolean;
  /** Run exactly these steps (always re-executed); the rest are skipped. */
  only?: StepName[];
  /** Audio runs: which backends generate base theme, emotion themes and ambience. */
  providers?: { music: AudioMusicBackend; emotionMusic: AudioMusicBackend; sfx: AudioSfxBackend };
  /** Re-generate theme / emotion / ambience tracks even if prompts already match. */
  force?: boolean;
};

export type RunArgs = PipelineContext & RunOptions;

/** Any kind: text and audio runs of a book never overlap. */
export async function hasActiveRun(bookId: string) {
  const { data } = await createAdminClient()
    .from("book_music_pipeline_runs")
    .select("id")
    .eq("book_id", bookId)
    .eq("status", "running")
    .gte("started_at", new Date(Date.now() - STALE_RUN_MS).toISOString())
    .limit(1);
  return (data?.length ?? 0) > 0;
}

/** A user's text runs go one at a time; the rest wait as `queued`. */
export async function userHasActiveTextRun(userId: string, exceptBookId?: string) {
  let query = createAdminClient()
    .from("book_music_pipeline_runs")
    .select("id")
    .eq("user_id", userId)
    .eq("kind", "text")
    .eq("status", "running")
    .gte("started_at", new Date(Date.now() - STALE_RUN_MS).toISOString())
    .limit(1);
  if (exceptBookId) query = query.neq("book_id", exceptBookId);
  const { data } = await query;
  return (data?.length ?? 0) > 0;
}

export async function createRun(bookId: string, userId: string, kind: RunKind = "text"): Promise<PipelineContext> {
  const admin = createAdminClient();

  await admin
    .from("book_music_pipeline_runs")
    .update({ status: "failed", finished_at: new Date().toISOString(), error: "Superseded by a new run" })
    .eq("book_id", bookId)
    .eq("status", "running");

  const { data, error } = await admin
    .from("book_music_pipeline_runs")
    .insert({ book_id: bookId, user_id: userId, kind })
    .select("id")
    .single();
  if (error) throw new Error(error.message);

  const ctx = { runId: data.id as string, bookId, userId };
  const { error: stepsError } = await admin.from("book_music_pipeline_steps").insert(
    PIPELINES[kind].map((step) => ({ run_id: ctx.runId, book_id: bookId, user_id: userId, step })),
  );
  if (stepsError) throw new Error(stepsError.message);

  if (kind === "text") await updateBook(bookId, { status: "processing", error: null });
  return ctx;
}

export async function setWorkflowRunId(runId: string, workflowRunId: string) {
  await createAdminClient().from("book_music_pipeline_runs").update({ workflow_run_id: workflowRunId }).eq("id", runId);
}

/**
 * Steps finished in the run being resumed (the previous run of this kind).
 * Older runs don't count: a reset or a later failure may have invalidated them.
 */
async function completedSteps(bookId: string, currentRunId: string, kind: RunKind) {
  const admin = createAdminClient();
  const { data: previous } = await admin
    .from("book_music_pipeline_runs")
    .select("id")
    .eq("book_id", bookId)
    .eq("kind", kind)
    .neq("id", currentRunId)
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!previous) return new Set<string>();
  const { data } = await admin
    .from("book_music_pipeline_steps")
    .select("step, status")
    .eq("run_id", previous.id)
    .in("status", ["done", "skipped"]);
  return new Set((data ?? []).map((r) => r.step as string));
}

async function resetBookData(bookId: string) {
  const admin = createAdminClient();
  await admin.from("book_music_scenes").delete().eq("book_id", bookId);
  await admin.from("book_music_locations").delete().eq("book_id", bookId);
  await admin.from("book_music_paragraphs").delete().eq("book_id", bookId);
  await updateBook(bookId, { profile: null, language: null, paragraph_count: null, scene_count: null });
}

async function updateStep(ctx: PipelineContext, step: StepName, patch: Record<string, unknown>) {
  await createAdminClient()
    .from("book_music_pipeline_steps")
    .update(patch)
    .eq("run_id", ctx.runId)
    .eq("step", step);
}

/** Resets data if asked, marks already-finished steps as skipped and returns the steps to run. */
export async function beginRun(args: RunArgs): Promise<StepName[]> {
  const ctx = { runId: args.runId, bookId: args.bookId, userId: args.userId };
  if (!ctx.runId) throw new Error("run id missing");
  if (args.reset && args.kind === "text") {
    await resetBookData(ctx.bookId);
    await logEvent(ctx, null, "info", "Kitap verileri sıfırlandı, baştan işleniyor");
  }
  const done = args.reset || args.only ? new Set<string>() : await completedSteps(ctx.bookId, ctx.runId, args.kind);
  await logEvent(ctx, null, "info", args.kind === "audio" ? "Ses üretimi başladı" : args.kind === "characters" ? "Karakter çıkarımı başladı" : "İşlem başladı", {
    kind: args.kind,
    resumeFrom: [...done],
    only: args.only,
    providers: args.providers,
  });

  const toRun: StepName[] = [];
  let mustRun = false;
  for (const step of PIPELINES[args.kind]) {
    const skip = args.only ? !args.only.includes(step) : !mustRun && done.has(step);
    if (skip) {
      const now = new Date().toISOString();
      await updateStep(ctx, step, { status: "skipped", progress: 1, started_at: now, finished_at: now });
      continue;
    }
    toRun.push(step);
    if (!INDEPENDENT_TEXT_STEPS.has(step)) mustRun = true;
  }
  return toRun;
}

/**
 * Runs one step until it finishes or its time slice ends. Steps resume from
 * their own saved output, so calling again after `done: false` continues.
 */
export async function runStepSlice(args: RunArgs, step: StepName, slice: number): Promise<{ done: boolean }> {
  const ctx: PipelineContext = {
    runId: args.runId,
    bookId: args.bookId,
    userId: args.userId,
    providers: args.providers,
    force: args.force,
  };
  const started = Date.now();
  if (slice === 0) {
    await updateStep(ctx, step, { status: "running", started_at: new Date(started).toISOString(), error: null });
    if (args.kind === "text") await updateBook(ctx.bookId, { current_step: step });
  }

  let lastProgressWrite = 0;
  try {
    await STEPS[step](ctx, {
      deadline: SLICE_MS ? started + SLICE_MS : Number.MAX_SAFE_INTEGER,
      progress: async (value, detail) => {
        if (Date.now() - lastProgressWrite < 1500 && value < 1) return;
        lastProgressWrite = Date.now();
        await updateStep(ctx, step, { progress: value, detail: detail ?? null });
      },
    });
  } catch (err) {
    if (!(err instanceof TimeBudgetError)) throw err;
    await flushCostLookups();
    await logEvent(ctx, step, "info", "Süre dilimi doldu, adım kaldığı yerden sürüyor", { slice: slice + 1 });
    return { done: false };
  }

  await flushCostLookups();
  await updateStep(ctx, step, { status: "done", progress: 1, finished_at: new Date().toISOString() });
  await logEvent(ctx, step, "info", "Adım tamamlandı", { durationMs: Date.now() - started, slices: slice + 1 });
  return { done: true };
}

export async function finishRun(args: RunArgs, startedAt: number) {
  const ctx = { runId: args.runId, bookId: args.bookId, userId: args.userId };
  const admin = createAdminClient();
  await flushCostLookups();
  await admin
    .from("book_music_pipeline_runs")
    .update({ status: "done", finished_at: new Date().toISOString() })
    .eq("id", ctx.runId);
  if (args.kind === "text") {
    const { count } = await admin
      .from("book_music_scenes")
      .select("id", { count: "exact", head: true })
      .eq("book_id", ctx.bookId);
    await updateBook(ctx.bookId, { status: "ready", current_step: null, scene_count: count ?? 0 });
  }
  await logEvent(ctx, null, "info", "İşlem tamamlandı", { kind: args.kind, durationMs: Date.now() - startedAt });
}

export async function failRun(args: RunArgs, step: StepName | null, message: string, stack?: string) {
  const ctx = { runId: args.runId, bookId: args.bookId, userId: args.userId };
  const admin = createAdminClient();
  await flushCostLookups();
  if (step) await updateStep(ctx, step, { status: "failed", error: message, finished_at: new Date().toISOString() });
  await admin
    .from("book_music_pipeline_runs")
    .update({ status: "failed", finished_at: new Date().toISOString(), error: message })
    .eq("id", ctx.runId);
  if (args.kind === "text") await updateBook(ctx.bookId, { status: "failed", error: message });
  await logEvent(ctx, step, "error", "İşlem durdu", { kind: args.kind, error: message, stack });
}

/** Oldest queued book of the user, if no other text run is going. */
export async function nextQueuedBook(userId: string) {
  if (await userHasActiveTextRun(userId)) return null;
  const { data } = await createAdminClient()
    .from("book_music_books")
    .select("id")
    .eq("user_id", userId)
    .eq("status", "queued")
    .order("created_at")
    .limit(1)
    .maybeSingle();
  return (data?.id as string | undefined) ?? null;
}

/** Transient provider/network failures are worth a workflow-level retry; anything else is final. */
export function isTransient(message: string) {
  return /\b(429|500|502|503|504|529)\b|rate.?limit|overloaded|timeout|timed out|ECONNRESET|ETIMEDOUT|ENOTFOUND|fetch failed|socket hang up|network/i.test(message);
}
