export type Paragraph = {
  idx: number;
  text: string;
  separator: string;
  chapterIdx: number;
  isHeading: boolean;
};

export const MAX_PARAGRAPH_CHARS = 1500;

const HEADING_RE =
  /^(?:(?:BÖLÜM|Bölüm|bölüm|KISIM|Kısım|CHAPTER|Chapter|PART|Part|BOOK|Book|PROLOG|Prolog|PROLOGUE|Prologue|EPİLOG|Epilog|EPILOGUE|Epilogue)\b.*|[IVXLCDM]+\.?|\d{1,3}\.?|\d{1,3}\.?\s*(?:BÖLÜM|Bölüm))$/;

function isHeading(text: string) {
  const lines = text.split("\n");
  return text.length <= 120 && lines.length <= 2 && HEADING_RE.test(lines[0].trim());
}

/** A short opening line without sentence punctuation, i.e. the book title. */
function isTitleLine(text: string) {
  return text.length <= 100 && !text.includes("\n") && !/[.!?…:;,"“”«»]$/.test(text.trim());
}

const SENTENCE_END_RE = /[.!?…]["'»”’)\]]*(\s+)/g;

/** Splits a long paragraph at sentence boundaries; returns [text, separator] pairs. */
function splitLong(text: string): Array<[string, string]> {
  if (text.length <= MAX_PARAGRAPH_CHARS) return [[text, ""]];

  const parts: Array<[string, string]> = [];
  let start = 0;
  let lastCut: { end: number; sepEnd: number } | null = null;

  for (const m of text.matchAll(SENTENCE_END_RE)) {
    const sepStart = m.index! + m[0].length - m[1].length;
    const sepEnd = m.index! + m[0].length;
    if (sepEnd >= text.length) break;
    if (sepStart - start > MAX_PARAGRAPH_CHARS && lastCut) {
      parts.push([text.slice(start, lastCut.end), text.slice(lastCut.end, lastCut.sepEnd)]);
      start = lastCut.sepEnd;
    }
    lastCut = { end: sepStart, sepEnd };
  }
  if (lastCut && text.length - start > MAX_PARAGRAPH_CHARS && lastCut.end > start) {
    parts.push([text.slice(start, lastCut.end), text.slice(lastCut.end, lastCut.sepEnd)]);
    start = lastCut.sepEnd;
  }
  parts.push([text.slice(start), ""]);
  return parts;
}

/**
 * Splits normalized text into paragraphs on blank lines. The invariant
 * `paragraphs.map(p => p.text + p.separator).join("") === text` always holds.
 */
export function splitParagraphs(text: string, knownHeadings?: ReadonlySet<string>): Paragraph[] {
  const pieces = text.split(/(\n[ \t]*\n\s*)/);
  const out: Paragraph[] = [];
  let chapterIdx = 0;
  let seenHeading = false;

  for (let i = 0; i < pieces.length; i += 2) {
    const body = pieces[i];
    const blockSep = pieces[i + 1] ?? "";
    if (!body) {
      if (out.length) out[out.length - 1].separator += blockSep;
      continue;
    }

    // Formats with real heading styles (DOCX) report them; otherwise guess from the text.
    const chapterHeading = isHeading(body) || (body.length <= 200 && !!knownHeadings?.has(body.trim()));
    const heading = chapterHeading || (out.length === 0 && isTitleLine(body));
    if (chapterHeading) {
      if (seenHeading) chapterIdx++;
      seenHeading = true;
    }

    const split = heading ? [[body, ""] as [string, string]] : splitLong(body);
    split.forEach(([part, sep], j) => {
      out.push({
        idx: out.length,
        text: part,
        separator: j === split.length - 1 ? sep + blockSep : sep,
        chapterIdx,
        isHeading: heading,
      });
    });
  }
  return out;
}

export function joinParagraphs(paragraphs: Array<{ text: string; separator: string }>) {
  return paragraphs.map((p) => p.text + p.separator).join("");
}

export function wordCount(text: string) {
  return text.split(/\s+/).filter(Boolean).length;
}
