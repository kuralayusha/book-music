import { FatalError, getStepMetadata } from "workflow";
import { start } from "workflow/api";
import type { StepName } from "@/lib/pipeline/types";
import type { RunArgs } from "@/lib/pipeline/runner";

export async function beginRunStep(args: RunArgs): Promise<StepName[]> {
  "use step";
  const { beginRun } = await import("@/lib/pipeline/runner");
  return beginRun(args);
}

/** A failed slice is retried only for transient errors; model calls already retry inside. */
export async function runSliceStep(args: RunArgs, step: StepName, slice: number): Promise<{ done: boolean }> {
  "use step";
  const { runStepSlice, isTransient } = await import("@/lib/pipeline/runner");
  try {
    return await runStepSlice(args, step, slice);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const { attempt } = getStepMetadata();
    console.error(`[book-music:${args.bookId.slice(0, 8)}:${step}] slice ${slice} attempt ${attempt} failed:`, message);
    if (isTransient(message)) throw err;
    // Wrap as FatalError so the workflow does not retry the whole director DAG;
    // keep the original message so the UI/DB show the real cause.
    throw new FatalError(message);
  }
}
runSliceStep.maxRetries = 2;

export async function finishRunStep(args: RunArgs, startedAt: number) {
  "use step";
  const { finishRun } = await import("@/lib/pipeline/runner");
  await finishRun(args, startedAt);
}

export async function failRunStep(args: RunArgs, step: StepName | null, message: string) {
  "use step";
  const { failRun } = await import("@/lib/pipeline/runner");
  await failRun(args, step, message);
}

/** Starts the user's oldest queued book once this text run has ended. */
export async function startQueuedStep(userId: string) {
  "use step";
  const { nextQueuedBook, createRun, setWorkflowRunId } = await import("@/lib/pipeline/runner");
  const bookId = await nextQueuedBook(userId);
  if (!bookId) return null;
  const ctx = await createRun(bookId, userId, "text");
  if (!ctx.runId) return null;
  const { pipelineWorkflow } = await import("./index");
  const run = await start(pipelineWorkflow, [{ ...ctx, kind: "text" }]);
  await setWorkflowRunId(ctx.runId, run.runId);
  return bookId;
}
