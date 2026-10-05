import type { ParagraphRow } from "./data";

/** Groups consecutive paragraphs into windows of at most `maxChars`, preferring to break before headings. */
export function windowParagraphs(paragraphs: ParagraphRow[], maxChars: number) {
  const windows: ParagraphRow[][] = [];
  let current: ParagraphRow[] = [];
  let size = 0;

  for (const p of paragraphs) {
    const len = p.text.length + 8;
    const nearFull = size > maxChars * 0.8;
    if (current.length && (size + len > maxChars || (nearFull && p.is_heading))) {
      windows.push(current);
      current = [];
      size = 0;
    }
    current.push(p);
    size += len;
  }
  if (current.length) windows.push(current);
  return windows;
}
