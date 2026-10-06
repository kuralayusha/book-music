/** Pure chapter tagging for stored paragraph chunks. Language-agnostic; starts come from the AI step. */

export type ChapterTag = { chapterIdx: number; isHeading: boolean };

/** Keep only unique, in-range, ascending paragraph ids. */
export function normalizeChapterStarts(validIdxs: ReadonlySet<number>, raw: number[]) {
  return [...new Set(raw.filter((idx) => validIdxs.has(idx)))].sort((a, b) => a - b);
}

/**
 * First start is chapter 0 (front matter before it shares that chapter).
 * Each later start increments. Only start ids are headings.
 */
export function tagChapterChunks(idxs: number[], rawStarts: number[]): ChapterTag[] {
  const valid = new Set(idxs);
  const starts = new Set(normalizeChapterStarts(valid, rawStarts));
  let chapterIdx = 0;
  let seen = false;
  return idxs.map((idx) => {
    const isHeading = starts.has(idx);
    if (isHeading) {
      if (seen) chapterIdx++;
      seen = true;
    }
    return { chapterIdx, isHeading };
  });
}

function collapse(s: string) {
  return s.replace(/\s+/g, " ").trim();
}

function isRoman(token: string) {
  return /^[ivxlcdm]+$/i.test(token);
}

/** Short line that can stand as a chapter name, not opening prose. */
export function isChapterTitleLike(s: string) {
  const t = collapse(s);
  if (t.length < 2 || t.length > 72) return false;
  if (/^[“"«„]/.test(t)) return false;
  if (/[.!?]/.test(t.slice(0, -1))) return false;
  const words = t.split(" ");
  if (words.length > 10) return false;
  const lowerLong = words.filter((w) => /^\p{Ll}/u.test(w) && [...w].length > 3);
  return lowerLong.length < 3;
}

function looksLikeLabelOnly(heading: string) {
  const t = collapse(heading);
  if (!t || t.length > 48) return false;
  const words = t.split(" ");
  if (words.length > 4) return false;
  if (/\d/.test(t)) return true;
  if (/第[^章]{0,12}章/u.test(t)) return true;
  if (words.some(isRoman)) return true;
  return words.length >= 2 && words.every((w) => w === w.toLocaleUpperCase() && /\p{L}/u.test(w));
}

function nameFromHeading(text: string): string | null {
  const lines = text.split(/\n+/).map((s) => s.trim()).filter(Boolean);
  if (lines.length >= 2) {
    const rest = collapse(lines.slice(1).join(" "));
    if (rest.length >= 2) return rest;
  }
  const one = collapse(lines.join(" "));
  if (!one) return null;

  const sep = one.split(/\s*[:：—–]\s*/);
  if (sep.length >= 2) {
    const last = sep.at(-1) ?? "";
    if (last.length >= 2) return last;
  }

  const cjk = one.match(/^第[^章]{0,12}章\s+(.+)$/u);
  if (cjk?.[1] && cjk[1].length >= 2) return cjk[1];

  const dot = one.match(/^(.{1,40})\.\s+(.{3,})$/u);
  if (dot) {
    const prefix = dot[1];
    const rest = dot[2];
    const pWords = prefix.split(/\s+/);
    const label =
      pWords.length <= 4 &&
      (/\d/.test(prefix) || pWords.some(isRoman) || pWords.every((w) => w === w.toLocaleUpperCase()));
    if (label) return rest;
  }
  return null;
}

/**
 * Menu label: the chapter's own name, without "Chapter 1:" / "BİRİNCİ BÖLÜM:".
 * If the book only numbers chapters, keep that printed label.
 */
export function chapterDisplayTitle(heading: string | undefined, next: string | undefined, fallback: string) {
  const named = nameFromHeading(heading ?? "");
  if (named) return named;
  const h = collapse(heading ?? "");
  if (h && looksLikeLabelOnly(h) && next && isChapterTitleLike(next)) return collapse(next);
  return h || fallback;
}

export function titleForChapter(
  paras: Array<{ idx: number; text: string; isHeading?: boolean; is_heading?: boolean }>,
  fallback: string,
) {
  const heading = [...paras].reverse().find((p) => p.isHeading ?? p.is_heading);
  if (!heading) return fallback;
  const next = paras.find((p) => p.idx === heading.idx + 1);
  return chapterDisplayTitle(heading.text, next?.text, fallback);
}
