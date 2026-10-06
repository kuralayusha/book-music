import { createAdminClient } from "@/lib/supabase/admin";
import { models, thinking } from "@/lib/ai/models";
import { HYPHENS_SYSTEM } from "@/lib/ai/prompts";
import { HyphenWindow } from "@/lib/ai/schemas";
import { trackedGenerateObject } from "@/lib/ai/tracked";
import { applyHyphenRepairs, findHyphenSpans, isSafeHyphenJoin, type HyphenRepair } from "@/lib/ingest/hyphens";
import { logEvent } from "../context";
import { fetchParagraphs, getBook, stepCheckpoint, type ParagraphRow } from "../data";
import { checkDeadline, type StepFn } from "../types";

const WINDOW_CHARS = 80_000;
const CONTEXT = 36;

type Candidate = { idx: number; at: number; find: string; context: string };

function snippet(text: string, at: number, find: string) {
  const a = Math.max(0, at - CONTEXT);
  const b = Math.min(text.length, at + find.length + CONTEXT);
  return `${text.slice(a, at)}«${find}»${text.slice(at + find.length, b)}`.replace(/\s+/g, " ");
}

function collect(paragraphs: ParagraphRow[]) {
  const out: Candidate[] = [];
  for (const p of paragraphs) {
    for (const span of findHyphenSpans(p.text)) {
      out.push({ idx: p.idx, at: span.at, find: span.find, context: snippet(p.text, span.at, span.find) });
    }
  }
  return out;
}

function windowsOf(candidates: Candidate[]) {
  const windows: Candidate[][] = [];
  let current: Candidate[] = [];
  let size = 0;
  for (const c of candidates) {
    const len = c.context.length + 24;
    if (current.length && size + len > WINDOW_CHARS) {
      windows.push(current);
      current = [];
      size = 0;
    }
    current.push(c);
    size += len;
  }
  if (current.length) windows.push(current);
  return windows;
}

function formatWindow(items: Candidate[]) {
  return items
    .map((c, i) => `${i + 1}. para=${c.idx} at=${c.at} find=${JSON.stringify(c.find)}\n   …${c.context}…`)
    .join("\n");
}

export const hyphensStep: StepFn = async (ctx, { progress, deadline }) => {
  const book = await getBook(ctx.bookId);
  const paragraphs = await fetchParagraphs(ctx.bookId);
  const candidates = collect(paragraphs);

  const repairs: HyphenRepair[] = [];
  if (candidates.length) {
    const windows = windowsOf(candidates);
    const checkpoint = stepCheckpoint<HyphenRepair[]>(ctx, book, "hyphens");
    for (let w = 0; w < windows.length; w++) {
      const cached = await checkpoint.get(w);
      if (cached) {
        repairs.push(...cached);
        await progress((w + 1) / windows.length, `Pencere ${w + 1}/${windows.length}`);
        continue;
      }
      checkDeadline(deadline);
      const items = windows[w];
      const allowed = new Set(items.map((c) => `${c.idx}:${c.at}:${c.find}`));
      const result = await trackedGenerateObject({
        ctx,
        step: "hyphens",
        model: models.sceneAnalysis,
        schema: HyphenWindow,
        system: HYPHENS_SYSTEM,
        thinking: thinking.hyphens,
        prompt: `BOOK: ${book.title}\nWINDOW ${w + 1}/${windows.length}\nCandidates:\n${formatWindow(items)}`,
        meta: { kind: "hyphens", window: w, candidates: items.length },
      });
      const kept = result.repairs.filter((r) => allowed.has(`${r.idx}:${r.at}:${r.find}`) && isSafeHyphenJoin(r.find, r.replace));
      await checkpoint.set(w, kept);
      repairs.push(...kept);
      await progress((w + 1) / windows.length, `Pencere ${w + 1}/${windows.length}`);
    }
  }

  const byPara = new Map<number, HyphenRepair[]>();
  for (const r of repairs) {
    const list = byPara.get(r.idx) ?? [];
    list.push(r);
    byPara.set(r.idx, list);
  }

  const admin = createAdminClient();
  let changed = 0;
  let applied = 0;
  for (const p of paragraphs) {
    const next = applyHyphenRepairs(p.text, byPara.get(p.idx) ?? []);
    if (next.text === p.text) continue;
    const { error } = await admin
      .from("book_music_paragraphs")
      .update({ text: next.text })
      .eq("book_id", ctx.bookId)
      .eq("idx", p.idx);
    if (error) throw new Error(`hyphen update failed: ${error.message}`);
    changed++;
    applied += next.applied;
  }

  await logEvent(ctx, "hyphens", "info", "Tire kırılmaları chunk'lara uygulandı", {
    candidates: candidates.length,
    repairs: repairs.length,
    applied,
    paragraphsChanged: changed,
  });
  await progress(1);
};
