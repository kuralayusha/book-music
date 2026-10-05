/**
 * Minimal RTF → plain text converter. Keeps only the visible body text:
 * formatting, tables of fonts/colors/styles, pictures, headers/footers and
 * other "destination" groups are dropped. Paragraph breaks (\par) become a
 * blank line so the regular paragraph splitter can work on the result.
 */

const SKIP_DESTINATIONS = new Set([
  "fonttbl", "colortbl", "stylesheet", "info", "pict", "object", "header", "headerl", "headerr", "headerf",
  "footer", "footerl", "footerr", "footerf", "footnote", "fldinst", "listtable", "listoverridetable",
  "revtbl", "rsidtbl", "xmlnstbl", "themedata", "colorschememapping", "latentstyles", "datastore",
  "generator", "mmathPr", "pgdsctbl", "shp", "shpinst", "nonshppict", "filetbl", "userprops",
]);

const SYMBOLS: Record<string, string> = {
  par: "\n\n", sect: "\n\n", page: "\n\n", row: "\n\n", line: "\n", tab: "\t", cell: "\t",
  emdash: "—", endash: "–", emspace: " ", enspace: " ", qmspace: " ",
  lquote: "‘", rquote: "’", ldblquote: "“", rdblquote: "”", bullet: "•",
};

// Windows font charset → code page
const CHARSET_CODEPAGE: Record<number, number> = {
  128: 932, 129: 949, 134: 936, 136: 950, 161: 1253, 162: 1254, 163: 1258,
  177: 1255, 178: 1256, 186: 1257, 204: 1251, 222: 874, 238: 1250,
};

function codepageLabel(cp: number) {
  const named: Record<number, string> = { 932: "shift_jis", 936: "gbk", 949: "euc-kr", 950: "big5" };
  return named[cp] ?? `windows-${cp}`;
}

const decoders = new Map<number, TextDecoder>();
function decoderFor(cp: number) {
  let d = decoders.get(cp);
  if (!d) {
    try {
      d = new TextDecoder(codepageLabel(cp));
    } catch {
      d = new TextDecoder("windows-1252");
    }
    decoders.set(cp, d);
  }
  return d;
}

type GroupState = { skip: boolean; uc: number; font: number | null };

export function isRtf(bytes: ArrayBuffer) {
  return new TextDecoder("latin1").decode(bytes.slice(0, 5)) === "{\\rtf";
}

export function rtfToText(bytes: ArrayBuffer): { text: string; codepage: number } {
  const src = new TextDecoder("latin1").decode(bytes);

  const ansiCp = Number(/\\ansicpg(\d+)/.exec(src)?.[1] ?? 1252);
  const fontCp = new Map<number, number>();
  for (const m of src.matchAll(/\\f(\d+)(?:\\[a-z]+-?\d* ?)*?\\fcharset(\d+)/g)) {
    const cp = CHARSET_CODEPAGE[Number(m[2])];
    if (cp) fontCp.set(Number(m[1]), cp);
  }
  const defaultFont = Number(/\\deff(\d+)/.exec(src)?.[1] ?? NaN);

  let out = "";
  let bytesBuf: number[] = [];
  let bufCp = ansiCp;
  let state: GroupState = { skip: false, uc: 1, font: Number.isNaN(defaultFont) ? null : defaultFont };
  const stack: GroupState[] = [];
  let skipChars = 0;

  const cpOf = () => (state.font !== null ? fontCp.get(state.font) : undefined) ?? ansiCp;
  const flush = () => {
    if (bytesBuf.length) {
      out += decoderFor(bufCp).decode(new Uint8Array(bytesBuf));
      bytesBuf = [];
    }
  };
  const emit = (s: string) => {
    if (state.skip) return;
    flush();
    out += s;
  };
  const emitByte = (b: number) => {
    if (state.skip) return;
    const cp = cpOf();
    if (cp !== bufCp) {
      flush();
      bufCp = cp;
    }
    bytesBuf.push(b);
  };
  /** Returns true if this visible unit was swallowed as a \uN fallback. */
  const consumeFallback = () => {
    if (skipChars > 0) {
      skipChars--;
      return true;
    }
    return false;
  };

  let i = 0;
  while (i < src.length) {
    const ch = src[i];

    if (ch === "{") {
      stack.push(state);
      state = { ...state };
      skipChars = 0;
      i++;
      if (src.startsWith("\\*", i)) {
        state.skip = true;
        i += 2;
      }
      continue;
    }
    if (ch === "}") {
      flush();
      state = stack.pop() ?? state;
      skipChars = 0;
      i++;
      continue;
    }
    if (ch === "\r" || ch === "\n") {
      i++;
      continue;
    }
    if (ch !== "\\") {
      if (!consumeFallback()) {
        const code = ch.charCodeAt(0);
        if (code > 127) emitByte(code);
        else emit(ch);
      }
      i++;
      continue;
    }

    const next = src[i + 1];
    if (next === undefined) break;

    if (next === "'") {
      const b = Number.parseInt(src.slice(i + 2, i + 4), 16);
      i += 4;
      if (!consumeFallback() && !Number.isNaN(b)) emitByte(b);
      continue;
    }
    if (next === "\\" || next === "{" || next === "}") {
      if (!consumeFallback()) emit(next);
      i += 2;
      continue;
    }
    if (next === "~") {
      if (!consumeFallback()) emit("\u00A0");
      i += 2;
      continue;
    }
    if (next === "_") {
      if (!consumeFallback()) emit("\u2011");
      i += 2;
      continue;
    }
    if (next === "\r" || next === "\n") {
      emit("\n\n");
      i += 2;
      continue;
    }
    if (!/[a-zA-Z]/.test(next)) {
      // other control symbols (\-, \|, \: …) carry no visible text
      i += 2;
      continue;
    }

    const m = /^([a-zA-Z]+)(-?\d+)? ?/.exec(src.slice(i + 1, i + 40))!;
    const word = m[1];
    const param = m[2] !== undefined ? Number(m[2]) : null;
    i += 1 + m[0].length;

    if (word === "bin" && param) {
      i += param;
      continue;
    }
    if (SKIP_DESTINATIONS.has(word)) {
      state.skip = true;
      continue;
    }
    if (word === "uc" && param !== null) {
      state.uc = param;
      continue;
    }
    if (word === "u" && param !== null) {
      emit(String.fromCharCode(param < 0 ? param + 65536 : param));
      skipChars = state.uc;
      continue;
    }
    if (word === "f" && param !== null) {
      state.font = param;
      continue;
    }
    const symbol = SYMBOLS[word];
    if (symbol !== undefined) emit(symbol);
  }
  flush();

  return {
    text: out.replace(/[ \t]+\n/g, "\n"),
    codepage: ansiCp,
  };
}
