import "server-only";
import { models } from "@/lib/ai/models";
import { getPricing } from "@/lib/ai/tracked";
import { estimateTokens } from "@/lib/pipeline/data";
import { MAX_DIRECT_TOKENS, SUMMARY_WINDOW_CHARS } from "@/lib/pipeline/steps/profile";
import { WINDOW_CHARS } from "@/lib/pipeline/steps/scenes";

type Price = { input: number; output: number };

/** Used when the Gateway price list is unreachable; derived from real runs. */
const FALLBACK_PRICES: Record<string, Price> = {
  [models.sceneAnalysis]: { input: 0.75e-6, output: 3.75e-6 },
  [models.ocr]: { input: 0.75e-6, output: 3.75e-6 },
};

/**
 * Calibrated on processed books: every scene costs ~120 output tokens
 * (boundary, place, weather, summary); scenes average 2–5k characters; low
 * thinking adds a few hundred to a few thousand tokens per window.
 */
const SCENE_OUTPUT_TOKENS = 120;
const SCENE_CHARS = { min: 2000, max: 5000 };
const SCENES_THINKING = { low: 300, high: 4000 };
/** System prompt, profile and major-location list repeated in every window. */
const SCENES_PREFIX_TOKENS = 2500;
/** Profile output incl. thinking. */
const PROFILE_OUTPUT = { low: 1000, high: 5000 };
const PROMPT_OVERHEAD_TOKENS = 1500;
/** Validation retries. */
const RETRY_BUFFER = 1.15;

type Range = { low: number; high: number };
export type TextEstimate = {
  chars: number;
  tokens: number;
  scenes: Range;
  steps: Record<"profile" | "scenes", Range>;
  totalUsd: Range;
};

async function price(model: string): Promise<Price> {
  return (await getPricing(model)) ?? FALLBACK_PRICES[model] ?? { input: 0.75e-6, output: 3.75e-6 };
}

const callCost = (p: Price, input: number, output: number) => input * p.input + output * p.output;

const range = (low: number, high: number): Range => ({ low, high });

/** Gemini bills ~258 input tokens per attached PDF page; a book page is ~1.8k characters. */
const OCR_INPUT_TOKENS_PER_PAGE = 258;
const OCR_OUTPUT_TOKENS_PER_PAGE = { low: 400, high: 900 };
export const OCR_CHARS_PER_PAGE = 1800;
const OCR_PROMPT_TOKENS = 400;

export async function estimateOcrCost(pages: number): Promise<Range> {
  const p = await price(models.ocr);
  const chunks = Math.ceil(pages / 20);
  const input = pages * OCR_INPUT_TOKENS_PER_PAGE + chunks * OCR_PROMPT_TOKENS;
  return range(
    input * p.input + pages * OCR_OUTPUT_TOKENS_PER_PAGE.low * p.output,
    (input * p.input + pages * OCR_OUTPUT_TOKENS_PER_PAGE.high * p.output) * RETRY_BUFFER,
  );
}

export async function estimateTextCost(chars: number): Promise<TextEstimate> {
  const flash = await price(models.sceneAnalysis);
  const tokens = estimateTokens(chars);

  const profile =
    tokens <= MAX_DIRECT_TOKENS
      ? range(
          callCost(flash, tokens + PROMPT_OVERHEAD_TOKENS, PROFILE_OUTPUT.low),
          callCost(flash, tokens + PROMPT_OVERHEAD_TOKENS, PROFILE_OUTPUT.high),
        )
      : (() => {
          const windows = Math.ceil(chars / SUMMARY_WINDOW_CHARS);
          const summaries = callCost(flash, tokens + windows * PROMPT_OVERHEAD_TOKENS, windows * 1500);
          return range(
            summaries + callCost(flash, windows * 1500 + PROMPT_OVERHEAD_TOKENS, PROFILE_OUTPUT.low),
            summaries * 1.3 + callCost(flash, windows * 2500 + PROMPT_OVERHEAD_TOKENS, PROFILE_OUTPUT.high),
          );
        })();

  const sceneCount = range(Math.max(1, Math.ceil(chars / SCENE_CHARS.max)), Math.max(1, Math.ceil(chars / SCENE_CHARS.min)));
  const windows = Math.max(1, Math.ceil(chars / WINDOW_CHARS));
  const scenes = range(
    callCost(flash, tokens + windows * SCENES_PREFIX_TOKENS, windows * SCENES_THINKING.low + sceneCount.low * SCENE_OUTPUT_TOKENS),
    callCost(flash, tokens + windows * SCENES_PREFIX_TOKENS * 1.5, windows * SCENES_THINKING.high + sceneCount.high * SCENE_OUTPUT_TOKENS),
  );

  return {
    chars,
    tokens,
    scenes: sceneCount,
    steps: { profile, scenes },
    totalUsd: range(profile.low + scenes.low, (profile.high + scenes.high) * RETRY_BUFFER),
  };
}
