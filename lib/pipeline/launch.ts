import "server-only";
import { start } from "workflow/api";
import { pipelineWorkflow } from "@/workflows/pipeline";
import { createRun, setWorkflowRunId, type RunOptions } from "./runner";

export async function launchRun(bookId: string, userId: string, options: RunOptions) {
  const ctx = await createRun(bookId, userId, options.kind);
  if (!ctx.runId) throw new Error("run id missing");
  const run = await start(pipelineWorkflow, [{ ...ctx, ...options }]);
  await setWorkflowRunId(ctx.runId, run.runId);
  return { runId: ctx.runId, workflowRunId: run.runId };
}
