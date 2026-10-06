/** Typesetting hyphen leftovers inside a stored chunk (line-wrap, not dialogue dashes). */

const HYPHEN = String.raw`[\-\u00AD\u2010\u2011]`;
const WORD = String.raw`[\p{L}\p{M}'’]+`;
/** "gör-düğünü" / "gör- düğünü" — one hyphen between letter groups. */
export const SPLIT_SPAN_RE = new RegExp(`${WORD}${HYPHEN}+\\s*${WORD}`, "gu");
const SOFT_HYPHEN_RE = /\u00AD/g;

export type HyphenSpan = { at: number; find: string };
export type HyphenRepair = {
  idx: number;
  at: number;
  find: string;
  replace: string;
};

export function stripSoftHyphens(text: string) {
  return text.replace(SOFT_HYPHEN_RE, "");
}

export function findHyphenSpans(text: string): HyphenSpan[] {
  const out: HyphenSpan[] = [];
  for (const m of text.matchAll(SPLIT_SPAN_RE)) {
    if (m.index === undefined) continue;
    out.push({ at: m.index, find: m[0] });
  }
  return out;
}

function collapsed(find: string) {
  return find.replace(new RegExp(`${HYPHEN}+\\s*`, "gu"), "");
}

function isSingleWord(s: string) {
  return new RegExp(`^${WORD}$`, "u").test(s);
}

function edits(a: string, b: string) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 2) return 99;
  const n = a.length;
  const m = b.length;
  const prev = new Array(m + 1);
  const cur = new Array(m + 1);
  for (let j = 0; j <= m; j++) prev[j] = j;
  for (let i = 1; i <= n; i++) {
    cur[0] = i;
    for (let j = 1; j <= m; j++) {
      cur[j] = Math.min(
        prev[j] + 1,
        cur[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    for (let j = 0; j <= m; j++) prev[j] = cur[j];
  }
  return prev[m];
}

/** Code gate: AI may only glue a hyphen-split into one word, with at most a tiny spelling fix. */
export function isSafeHyphenJoin(find: string, replace: string) {
  if (!find || find === replace) return false;
  if (!isSingleWord(replace)) return false;
  if (!new RegExp(`${HYPHEN}`, "u").test(find)) return false;
  if ((find.match(new RegExp(HYPHEN, "gu")) ?? []).length !== 1) return false;
  return edits(collapsed(find), replace) <= 2;
}

export function applyHyphenRepairs(
  text: string,
  repairs: Array<Pick<HyphenRepair, "at" | "find" | "replace">>,
) {
  const ordered = [...repairs].sort((a, b) => b.at - a.at);
  let next = text;
  let applied = 0;
  for (const r of ordered) {
    if (r.at < 0 || r.at + r.find.length > next.length) continue;
    if (next.slice(r.at, r.at + r.find.length) !== r.find) continue;
    if (!isSafeHyphenJoin(r.find, r.replace)) continue;
    next = next.slice(0, r.at) + r.replace + next.slice(r.at + r.find.length);
    applied++;
  }
  const stripped = stripSoftHyphens(next);
  return { text: stripped, applied: applied + (stripped === next ? 0 : 1) };
}
