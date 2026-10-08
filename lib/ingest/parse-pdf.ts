/**
 * PDF → plain text. PDFs have no paragraphs, only positioned text runs, so
 * lines are rebuilt from coordinates and paragraphs are inferred from layout:
 * a bigger vertical gap, a first-line indent, a short previous line or a font
 * size change starts a new paragraph. Page numbers and running headers/footers
 * are dropped, and words hyphenated across lines are re-joined. The result
 * uses blank lines between paragraphs, like the TXT/RTF paths.
 */
import { extractTextItems, getDocumentProxy } from "unpdf";

type Item = { str: string; x: number; y: number; width: number; fontSize: number };
type Line = { text: string; x0: number; x1: number; y: number; size: number; page: number };

export function isPdf(bytes: ArrayBuffer) {
  return new TextDecoder("latin1").decode(bytes.slice(0, 5)) === "%PDF-";
}

const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};
const percentile = (xs: number[], p: number) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * p))];
};

function buildLines(items: Item[], page: number): Line[] {
  const sorted = items
    .filter((i) => i.str.length > 0)
    .sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: { items: Item[]; y: number; size: number }[] = [];
  for (const item of sorted) {
    const line = lines.find((l) => Math.abs(l.y - item.y) < Math.max(2, Math.min(l.size, item.fontSize) * 0.5));
    if (line) {
      line.items.push(item);
      line.size = Math.max(line.size, item.fontSize);
    } else {
      lines.push({ items: [item], y: item.y, size: item.fontSize });
    }
  }

  return lines
    .map((l) => {
      const parts = l.items.sort((a, b) => a.x - b.x);
      let text = "";
      let end = -Infinity;
      for (const p of parts) {
        const gap = p.x - end;
        if (text && gap > l.size * 0.2 && !/\s$/.test(text) && !/^\s/.test(p.str)) text += " ";
        text += p.str;
        end = Math.max(end, p.x + p.width);
      }
      return {
        text: text.replace(/\s+/g, " ").trim(),
        x0: parts[0].x,
        x1: end,
        y: l.y,
        size: l.size,
        page,
      };
    })
    .filter((l) => l.text.length > 0)
    .sort((a, b) => b.y - a.y);
}

const PAGE_NUMBER_RE = /^(?:[-–—]?\s*\d{1,4}\s*[-–—]?|\d{1,4}\s*\/\s*\d{1,4}|(?:sayfa|page|s\.)\s*\d{1,4}|[ivxlcdm]{1,6})$/i;

/** Removes page numbers and lines repeated at the top/bottom of many pages. */
function stripHeadersFooters(pages: Line[][]) {
  const key = (l: Line) => l.text.toLowerCase().replace(/\d+/g, "#");
  const counts = new Map<string, number>();
  for (const lines of pages) {
    const edges = new Set([...lines.slice(0, 2), ...lines.slice(-2)].map(key));
    for (const k of edges) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const threshold = Math.max(3, pages.length * 0.3);
  return pages.map((lines) =>
    lines.filter((l, i) => {
      const atEdge = i < 2 || i >= lines.length - 2;
      if (!atEdge) return true;
      if (PAGE_NUMBER_RE.test(l.text)) return false;
      return (counts.get(key(l)) ?? 0) < threshold;
    }),
  );
}

type Vocabulary = { plain: Set<string>; hyphenated: Set<string> };

function buildVocabulary(lines: Line[]): Vocabulary {
  const plain = new Set<string>();
  const hyphenated = new Set<string>();
  for (const l of lines) {
    // Skip the last word: it may be a fragment hyphenated across lines.
    const words = l.text.toLocaleLowerCase().match(/[\p{L}]+(?:-[\p{L}]+)*/gu) ?? [];
    for (const w of words.slice(0, -1)) (w.includes("-") ? hyphenated : plain).add(w);
  }
  return { plain, hyphenated };
}

/** Whether "left-" + "right…" at a line end is a real compound word, not typesetting. */
function keepsHyphen(a: string, b: string, vocab: Vocabulary) {
  const left = a.match(/[\p{L}\p{M}-]+[\-\u00AD\u2010\u2011]$/u)?.[0].replace(/[\-\u00AD\u2010\u2011]$/u, "").toLocaleLowerCase() ?? "";
  const rightWord = b.match(/^[\p{L}]+(?:-[\p{L}]+)*/u)?.[0].toLocaleLowerCase() ?? "";
  if (rightWord.includes("-") || left.includes("-")) return true;
  const right = rightWord.split("-")[0];
  if (vocab.plain.has(left + right)) return false;
  return vocab.hyphenated.has(`${left}-${right}`) || [...vocab.hyphenated].some((w) => w.startsWith(`${left}-${right}-`));
}

function joinLines(a: string, b: string, vocab: Vocabulary) {
  if (/\p{L}\u00AD$/u.test(a)) return a.slice(0, -1) + b;
  if (/[\p{L}\p{M}][\-\u00AD\u2010\u2011]$/u.test(a) && /^\p{L}/u.test(b)) {
    if (/^\p{Lu}/u.test(b) || keepsHyphen(a, b, vocab)) return a + b;
    return a.slice(0, -1) + b;
  }
  // A dash glued to the previous word ("and—") continues without a space.
  if (/\p{L}[—–]$/u.test(a)) return a + b;
  // A dash glued to the next word ("—and") or closing punctuation wrapped onto the next line.
  if (/^(?:[—–]\S|[’”.,;:!?)\]])/u.test(b)) return a + b;
  return `${a} ${b}`;
}

export const MAX_PDF_PAGES = 3000;
/** Below this many characters per page the PDF is treated as scanned images. */
const MIN_CHARS_PER_PAGE = 100;

export type PdfText = { text: string; pages: number; needsOcr: boolean };

export async function pdfToText(bytes: ArrayBuffer): Promise<PdfText> {
  const pdf = await getDocumentProxy(new Uint8Array(bytes.slice(0)));
  if (pdf.numPages > MAX_PDF_PAGES) {
    throw new Error(`PDF ${pdf.numPages} sayfa; en fazla ${MAX_PDF_PAGES} sayfa destekleniyor.`);
  }
  const { totalPages, items } = await extractTextItems(pdf);
  const pages = stripHeadersFooters(items.map((pageItems, i) => buildLines(pageItems as Item[], i)));
  const all = pages.flat();
  if (all.reduce((n, l) => n + l.text.length, 0) < MIN_CHARS_PER_PAGE * totalPages) {
    return { text: "", pages: totalPages, needsOcr: true };
  }

  const body = all.filter((l) => l.text.length > 30);
  const bodySize = median(body.map((l) => l.size)) || median(all.map((l) => l.size));
  const left = percentile(body.map((l) => l.x0), 0.1);
  const right = percentile(body.map((l) => l.x1), 0.9);
  const gaps: number[] = [];
  for (const lines of pages) {
    for (let i = 1; i < lines.length; i++) {
      const g = lines[i - 1].y - lines[i].y;
      if (g > 0 && Math.abs(lines[i].size - bodySize) < bodySize * 0.15) gaps.push(g);
    }
  }
  const lineGap = median(gaps) || bodySize * 1.2;
  const em = bodySize || 10;
  const centered = (l: Line) =>
    l.x0 > left + em && l.x1 < right - em && Math.abs(l.x0 - left - (right - l.x1)) < em * 2;

  const vocab = buildVocabulary(all);
  const paragraphs: string[] = [];
  let current = "";
  let prev: Line | null = null;
  for (const line of all) {
    let breakBefore = !prev;
    if (prev) {
      const samePage = prev.page === line.page;
      const sizeChange = Math.abs(line.size - prev.size) > Math.max(prev.size, line.size) * 0.15;
      const bigGap = samePage && prev.y - line.y > lineGap * 1.5;
      const indented = line.x0 > left + em * 0.8;
      const prevShort = prev.x1 < right - em * 2.5;
      // Multi-line titles: centered lines, or same-size lines larger than the body text.
      const headingBlock =
        samePage &&
        !sizeChange &&
        ((centered(prev) && centered(line)) || (line.size > bodySize * 1.15 && prev.y - line.y < line.size * 1.8));
      breakBefore = sizeChange || (!headingBlock && (bigGap || indented || prevShort));
    }
    if (breakBefore) {
      if (current) paragraphs.push(current);
      current = line.text;
    } else {
      current = joinLines(current, line.text, vocab);
    }
    prev = line;
  }
  if (current) paragraphs.push(current);

  return { text: paragraphs.join("\n\n"), pages: totalPages, needsOcr: false };
}
