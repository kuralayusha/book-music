/**
 * Compares the latest processed version of each gold-annotated book with its
 * annotation and prints scores. Results are saved so runs can be compared.
 *
 *   npm run eval            # all gold files
 *   npm run eval -- paperweight-library
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

type Gold = {
  title: string;
  paragraphCount: number;
  boundaries: Array<{ at: number; alts?: number[]; optional?: boolean }>;
  segments: Array<{ from: number; to: number; location: string[]; beds: string[]; weather: string[] }>;
};

type Scene = { idx: number; start_paragraph: number; end_paragraph: number; analysis: Record<string, unknown> | null };

/** Place labels of a scene; the pre-v2 mood analysis is read too so old runs stay comparable. */
function sceneLabels(analysis: Scene["analysis"]) {
  if (!analysis) return null;
  if (analysis.version === 2) {
    return {
      where: `${analysis.location} ${analysis.locationName} ${analysis.locationType}`.toLowerCase(),
      name: String(analysis.locationName),
      bed: String(analysis.bed),
      weather: String(analysis.weather) as string | null,
    };
  }
  const ambience = analysis.ambience as { bed?: string } | undefined;
  return {
    where: `${analysis.locationName} ${analysis.locationType}`.toLowerCase(),
    name: String(analysis.locationName),
    bed: ambience?.bed ?? "none",
    weather: null,
  };
}

const TOLERANCE = 1;
const GOLD_DIR = new URL("./gold/", import.meta.url);
const RESULTS_DIR = new URL("./results/", import.meta.url);

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, {
  auth: { persistSession: false },
});

function scoreBoundaries(gold: Gold, predicted: number[]) {
  const near = (p: number, b: Gold["boundaries"][number]) => [b.at, ...(b.alts ?? [])].some((g) => Math.abs(g - p) <= TOLERANCE);
  const required = gold.boundaries.filter((b) => !b.optional);
  const hit = required.filter((b) => predicted.some((p) => near(p, b)));
  const extra = predicted.filter((p) => !gold.boundaries.some((b) => near(p, b)));
  const precision = predicted.length ? (predicted.length - extra.length) / predicted.length : 1;
  const recall = required.length ? hit.length / required.length : 1;
  return {
    precision,
    recall,
    f1: precision + recall ? (2 * precision * recall) / (precision + recall) : 0,
    missed: required.filter((b) => !hit.includes(b)).map((b) => b.at),
    extra,
  };
}

/** Paragraph-weighted agreement of scene labels with the gold segment covering each paragraph. */
function scoreLabels(gold: Gold, scenes: Scene[]) {
  const totals = { location: 0, bed: 0, weather: 0, n: 0, weatherN: 0 };
  const misses: Record<string, Set<string>> = { location: new Set(), bed: new Set(), weather: new Set() };
  for (const seg of gold.segments) {
    for (let p = seg.from; p <= seg.to; p++) {
      const scene = scenes.find((s) => s.start_paragraph <= p && p <= s.end_paragraph);
      const a = sceneLabels(scene?.analysis ?? null);
      if (!a) continue;
      totals.n++;
      const label = `sahne ${scene!.idx + 1} / altın ${seg.from}-${seg.to}`;
      if (seg.location.some((k) => a.where.includes(k))) totals.location++; else misses.location.add(`${label}: ${a.name}`);
      if (seg.beds.includes(a.bed)) totals.bed++; else misses.bed.add(`${label}: ${a.bed}`);
      if (a.weather !== null) {
        totals.weatherN++;
        if (seg.weather.includes(a.weather)) totals.weather++; else misses.weather.add(`${label}: ${a.weather}`);
      }
    }
  }
  const r = (x: number, n = totals.n) => (n ? x / n : 0);
  return {
    location: r(totals.location),
    bed: r(totals.bed),
    weather: totals.weatherN ? r(totals.weather, totals.weatherN) : null,
    misses: Object.fromEntries(Object.entries(misses).map(([k, v]) => [k, [...v]])),
  };
}

async function evaluate(name: string) {
  const gold = JSON.parse(readFileSync(new URL(`${name}.json`, GOLD_DIR), "utf8")) as Gold;
  const { data: book, error } = await supabase
    .from("book_music_books")
    .select("id, title, paragraph_count, updated_at")
    .eq("title", gold.title)
    .eq("status", "ready")
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  if (!book) return console.log(`✗ ${name}: "${gold.title}" için hazır kitap yok`);
  if (book.paragraph_count !== gold.paragraphCount) {
    return console.log(`✗ ${name}: paragraf sayısı farklı (${book.paragraph_count} ≠ ${gold.paragraphCount}); altın set geçersiz`);
  }

  const [{ data: scenes }, { data: run }] = await Promise.all([
    supabase.from("book_music_scenes").select("idx, start_paragraph, end_paragraph, analysis").eq("book_id", book.id).order("idx"),
    supabase
      .from("book_music_pipeline_runs")
      .select("id")
      .eq("book_id", book.id)
      .eq("kind", "text")
      .eq("status", "done")
      .order("started_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  const { data: calls } = run
    ? await supabase.from("book_music_ai_calls").select("cost_usd, input_tokens, cached_tokens").eq("run_id", run.id)
    : { data: [] };
  const runCost = (calls ?? []).reduce((s, c) => s + Number(c.cost_usd ?? 0), 0);
  const input = (calls ?? []).reduce((s, c) => s + Number(c.input_tokens ?? 0), 0);
  const cached = (calls ?? []).reduce((s, c) => s + Number(c.cached_tokens ?? 0), 0);

  const predicted = (scenes ?? []).slice(1).map((s) => s.start_paragraph);
  const boundaries = scoreBoundaries(gold, predicted);
  const labels = scoreLabels(gold, (scenes ?? []) as Scene[]);
  const result = {
    name,
    bookId: book.id,
    evaluatedAt: new Date().toISOString(),
    scenes: scenes?.length ?? 0,
    runCostUsd: Number(runCost.toFixed(6)),
    cacheHitRatio: input ? Number((cached / input).toFixed(3)) : 0,
    boundaries,
    labels,
  };

  const f = (x: number | null | undefined) => (x === null || x === undefined ? "  —" : `${Math.round(x * 100)}%`.padStart(4));
  console.log(`\n${gold.title}  (${result.scenes} sahne, son metin çalıştırması $${result.runCostUsd}, önbellek ${f(result.cacheHitRatio)})`);
  console.log(`  sınır     F1 ${f(boundaries.f1)}  kesinlik ${f(boundaries.precision)}  bulma ${f(boundaries.recall)}  kaçan [${boundaries.missed}]  fazla [${boundaries.extra}]`);
  console.log(`  mekân ${f(labels.location)}  yatak ${f(labels.bed)}  hava ${f(labels.weather)}`);
  for (const [k, v] of Object.entries(labels.misses)) if (v.length) console.log(`    ${k}: ${v.join(" | ")}`);

  mkdirSync(RESULTS_DIR, { recursive: true });
  const previous = readdirSync(RESULTS_DIR).filter((f) => f.startsWith(`${name}--`)).sort().at(-1);
  if (previous) {
    const prev = JSON.parse(readFileSync(new URL(previous, RESULTS_DIR), "utf8")) as Partial<typeof result> & {
      labels: { location: number; bed?: number; ambience?: number };
      boundaries: { f1: number };
      evaluatedAt: string;
      runCostUsd: number;
    };
    const d = (a: number, b: number | undefined) => (b === undefined ? "?" : `${a >= b ? "+" : ""}${Math.round((a - b) * 100)}`);
    console.log(
      `  önceki (${prev.evaluatedAt.slice(0, 16)}) ile fark: sınır F1 ${d(boundaries.f1, prev.boundaries.f1)}, mekân ${d(labels.location, prev.labels.location)}, yatak ${d(labels.bed, prev.labels.bed ?? prev.labels.ambience)}, maliyet $${prev.runCostUsd} → $${result.runCostUsd}`,
    );
  }
  writeFileSync(new URL(`${name}--${result.evaluatedAt.replace(/[:.]/g, "-")}.json`, RESULTS_DIR), JSON.stringify(result, null, 2));
}

const only = process.argv[2];
const names = readdirSync(GOLD_DIR).filter((f) => f.endsWith(".json")).map((f) => f.replace(/\.json$/, ""));
for (const name of only ? names.filter((n) => n === only) : names) await evaluate(name);
