export type CharacterTier = "protagonist" | "major" | "supporting" | "minor";

export const TIER_RANK: Record<CharacterTier, number> = {
  protagonist: 4,
  major: 3,
  supporting: 2,
  minor: 1,
};

export function higherTier(a: CharacterTier, b: CharacterTier): CharacterTier {
  return TIER_RANK[a] >= TIER_RANK[b] ? a : b;
}

export function normalizeName(name: string) {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function slugifyName(name: string) {
  const slug = normalizeName(name).replace(/\s+/g, "_").slice(0, 60);
  return slug || "character";
}

const TITLES = new Set([
  "mr",
  "mrs",
  "miss",
  "ms",
  "dr",
  "sir",
  "lady",
  "lord",
  "professor",
  "profesor",
  "profesör",
  "bay",
  "bayan",
  "uncle",
  "aunt",
  "dayi",
  "teyze",
  "amca",
  "hala",
]);

function nameTokens(name: string) {
  return normalizeName(name)
    .split(" ")
    .filter((t) => t.length >= 2 && !TITLES.has(t));
}

function editDistance(a: string, b: string) {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (!m) return n;
  if (!n) return m;
  const row = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= n; j++) {
      const cur = row[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + cost);
      prev = cur;
    }
  }
  return row[n];
}

/**
 * Same person — conservative on purpose.
 * - Exact full name.
 * - Multi-token subset ("harry potter" ⊆ longer).
 * - Single token only as given name (first token), never surname alone
   ("harry"↔"harry potter" ok; "weasley"↔"ron weasley" not — family collapse).
 * - Two full names with same given name and near-identical surname (OCR).
 * Different given names + same surname → different people (Ron vs Fred Weasley).
 */
function samePerson(a: string[], b: string[]) {
  if (!a.length || !b.length) return false;
  if (a.join(" ") === b.join(" ")) return true;

  if (a.length >= 2 && b.length >= 2 && a.at(-1) === b.at(-1) && a[0] !== b[0]) {
    return false;
  }

  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];

  if (shorter.length >= 2 && shorter.every((t) => longer.includes(t))) return true;

  if (shorter.length === 1) {
    const t = shorter[0];
    if (t.length < 3) return false;
    // Given name only — never match surname-only nicknames across a family.
    return longer[0] === t;
  }

  if (a.length >= 2 && b.length >= 2 && a[0] === b[0]) {
    const lastA = a.at(-1)!;
    const lastB = b.at(-1)!;
    if (lastA.length >= 6 && lastB.length >= 6 && editDistance(lastA, lastB) <= 1) return true;
  }
  return false;
}

export function namesOverlap(a: string[], b: string[]) {
  const left = a.map(nameTokens).filter((t) => t.length);
  const right = b.map(nameTokens).filter((t) => t.length);
  for (const x of left) {
    for (const y of right) {
      if (samePerson(x, y)) return true;
    }
  }
  return false;
}

export function uniqueAliases(...groups: string[][]) {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const group of groups) {
    for (const raw of group) {
      const n = raw.trim();
      if (!n) continue;
      const key = normalizeName(n);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(n);
    }
  }
  return out;
}
