import type { SupabaseClient } from "@supabase/supabase-js";
import { PIPELINES, AUDIO_PARALLEL_STEPS, type RunKind, type StepName } from "./types";

/** Text steps scale with the book (ms per 1000 chars); audio steps take about the same time for any book (ms). */
const SCALES_WITH_TEXT = new Set<StepName>([...PIPELINES.text, ...PIPELINES.characters]);
const DEFAULT_MS: Record<StepName, number> = {
  parse: 30,
  paragraphs: 150,
  integrity: 30,
  hyphens: 200,
  chapters: 250,
  profile: 400,
  scenes: 1200,
  locations: 20,
  characters: 800,
  sound_identity: 90_000,
  theme: 90_000,
  emotion_themes: 210_000,
  ambience: 60_000,
};
const HISTORY_ROWS = 300;

type StepState = { step: string; status: string; progress: number | null; started_at: string | null };

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/** Per-step rates learned from the user's own finished steps, falling back to defaults. */
async function stepRates(supabase: SupabaseClient, userId: string, kind: RunKind) {
  const { data } = await supabase
    .from("book_music_pipeline_steps")
    .select("step, started_at, finished_at, book:book_music_books(char_count)")
    .eq("user_id", userId)
    .eq("status", "done")
    .in("step", [...PIPELINES[kind]])
    .not("finished_at", "is", null)
    .order("finished_at", { ascending: false })
    .limit(HISTORY_ROWS);

  const samples = new Map<StepName, number[]>();
  for (const row of data ?? []) {
    const step = row.step as StepName;
    const ms = new Date(row.finished_at!).getTime() - new Date(row.started_at!).getTime();
    const book = (Array.isArray(row.book) ? row.book[0] : row.book) as { char_count: number | null } | null;
    if (!(ms > 0)) continue;
    let value = ms;
    if (SCALES_WITH_TEXT.has(step)) {
      if (!book?.char_count) continue;
      value = (ms / book.char_count) * 1000;
    }
    samples.set(step, [...(samples.get(step) ?? []), value]);
  }
  return (step: StepName) => {
    const s = samples.get(step);
    return s?.length ? median(s) : DEFAULT_MS[step];
  };
}

/** Remaining milliseconds for a running pipeline, or null when no step is left. Call only for running runs. */
export async function estimateRemainingMs(
  supabase: SupabaseClient,
  book: { userId: string; charCount: number | null },
  kind: RunKind,
  steps: StepState[],
) {
  const byStep = new Map(steps.map((s) => [s.step, s]));
  if (!steps.some((s) => s.status === "running" || s.status === "pending")) return null;

  const rate = await stepRates(supabase, book.userId, kind);
  const charCount = book.charCount;
  const chars = charCount ?? 50_000;
  let total = 0;
  const parallelLeft: number[] = [];
  const parallel = new Set<string>(AUDIO_PARALLEL_STEPS);
  for (const step of PIPELINES[kind]) {
    const s = byStep.get(step);
    if (s && s.status !== "pending" && s.status !== "running") continue;
    const full = SCALES_WITH_TEXT.has(step) ? (rate(step) * chars) / 1000 : rate(step);
    let left: number;
    if (s?.status === "running") {
      const elapsed = s.started_at ? Date.now() - new Date(s.started_at).getTime() : 0;
      const progress = s.progress ?? 0;
      left = progress > 0 ? full * (1 - progress) : Math.max(full - elapsed, full * 0.1);
    } else {
      left = full;
    }
    if (kind === "audio" && parallel.has(step)) parallelLeft.push(left);
    else total += left;
  }
  return total + (parallelLeft.length ? Math.max(...parallelLeft) : 0);
}
