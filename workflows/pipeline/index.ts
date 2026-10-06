import type { RunArgs } from "@/lib/pipeline/runner";
import type { StepName } from "@/lib/pipeline/types";
import { groupPipelineSteps } from "@/lib/pipeline/types";
import { beginRunStep, failRunStep, finishRunStep, runSliceStep, startQueuedStep } from "./steps";

/**
 * Durable book pipeline: every pipeline step runs as one or more workflow
 * steps (time slices), so a long book survives function timeouts and
 * restarts without the user pressing "devam et".
 */
export async function pipelineWorkflow(args: RunArgs) {
  "use workflow";

  const startedAt = Date.now();
  let current: StepName | null = null;
  let failed: string | null = null;
  try {
    const steps = await beginRunStep(args);
    for (const group of groupPipelineSteps(args.kind, steps)) {
      await Promise.all(
        group.map(async (step) => {
          current = step;
          for (let slice = 0; ; slice++) {
            const { done } = await runSliceStep(args, step, slice);
            if (done) break;
          }
        }),
      );
    }
    current = null;
    await finishRunStep(args, startedAt);
  } catch (err) {
    failed = err instanceof Error ? err.message : String(err);
    await failRunStep(args, current, failed);
  }

  if (args.kind === "text") await startQueuedStep(args.userId);
  return { status: failed ? "failed" : "done", error: failed };
}
