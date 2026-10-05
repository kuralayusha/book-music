export type DecodedText = {
  text: string;
  encoding: string;
};

export function decodeTxt(bytes: ArrayBuffer): DecodedText {
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes), encoding: "utf-8" };
  } catch {
    return { text: new TextDecoder("windows-1254").decode(bytes), encoding: "windows-1254" };
  }
}

/**
 * Formatting-only normalization: BOM removal, line endings, and trimming blank
 * space around the whole document. Characters inside the text are never changed.
 */
export function normalizeText(text: string) {
  return text
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .replace(/^\s+/, "")
    .replace(/\s+$/, "");
}
