/**
 * DOCX → plain text. Word already stores paragraphs, so each <p>/<li> becomes
 * one blank-line-separated block and heading styles (h1–h3) are reported
 * separately so the paragraph splitter can mark them. Footnote markers and
 * the footnote list mammoth appends are dropped; the text itself is untouched.
 */
import mammoth from "mammoth";

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0" };

function decodeEntities(s: string) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") return String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

const inlineText = (html: string) =>
  decodeEntities(html.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, ""))
    .split("\n")
    .map((l) => l.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .trim();

export function isDocx(bytes: ArrayBuffer) {
  const head = new Uint8Array(bytes.slice(0, 4));
  return head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04;
}

export async function docxToText(bytes: ArrayBuffer): Promise<{ text: string; headings: string[] }> {
  // Node's build reads `buffer`, the browser build `arrayBuffer`.
  const input = { buffer: bytes, arrayBuffer: bytes } as unknown as { arrayBuffer: ArrayBuffer };
  const { value } = await mammoth.convertToHtml(input);
  const html = value
    .replace(/<sup><a href="#(?:foot|end)note-[^"]*"[^>]*>.*?<\/a><\/sup>/g, "")
    .replace(/<li id="(?:foot|end)note-[\s\S]*?<\/li>/g, "");

  const blocks: string[] = [];
  const headings: string[] = [];
  for (const m of html.matchAll(/<(h[1-6]|p|li)\b[^>]*>([\s\S]*?)<\/\1>/g)) {
    const text = inlineText(m[2]);
    if (!text) continue;
    blocks.push(text);
    if (/^h[1-3]$/.test(m[1])) headings.push(text);
  }
  if (!blocks.length) throw new Error("DOCX'te metin bulunamadı.");
  return { text: blocks.join("\n\n"), headings };
}
