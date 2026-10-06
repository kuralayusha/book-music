/**
 * Scene analysis scores four axes. Playback uses five leitmotif variants:
 * joy / sadness / fear stay 1:1; excitement splits by valence into bright vs dark.
 */

/** Axes scored on each scene by the LLM. */
export const EMOTION_SCORE_KEYS = ["joy", "sadness", "excitement", "fear"] as const;
export type EmotionScoreKey = (typeof EMOTION_SCORE_KEYS)[number];

/** Generated / playable theme variants (beds: emo:*). */
export const EMOTION_THEME_KEYS = ["joy", "sadness", "excitement_bright", "excitement_dark", "fear"] as const;
export type EmotionThemeKey = (typeof EMOTION_THEME_KEYS)[number];

/** @deprecated Prefer EmotionThemeKey for tracks; EmotionScoreKey for scene scores. */
export type EmotionKey = EmotionThemeKey;
/** @deprecated Use EMOTION_THEME_KEYS for generation/playback. */
export const EMOTION_KEYS = EMOTION_THEME_KEYS;

export const EMOTION_SCORE_LABELS: Record<EmotionScoreKey, string> = {
  joy: "Mutluluk",
  sadness: "Üzüntü",
  excitement: "Heyecan (enerji)",
  fear: "Korku",
};

export const EMOTION_LABELS: Record<EmotionThemeKey, string> = {
  joy: "Mutluluk",
  sadness: "Üzüntü",
  excitement_bright: "Heyecan (+)",
  excitement_dark: "Heyecan (−)",
  fear: "Korku",
};

/** Stored on `audio_tracks.bed` for kind=theme emotion variants. */
export const EMOTION_BED_PREFIX = "emo:";
export type EmotionBed = `${typeof EMOTION_BED_PREFIX}${EmotionThemeKey}`;

export const emotionBed = (emotion: EmotionThemeKey): EmotionBed => `${EMOTION_BED_PREFIX}${emotion}`;

export const isEmotionBed = (bed: string | null | undefined): bed is EmotionBed =>
  !!bed &&
  bed.startsWith(EMOTION_BED_PREFIX) &&
  (EMOTION_THEME_KEYS as readonly string[]).includes(bed.slice(EMOTION_BED_PREFIX.length));

export const emotionFromBed = (bed: EmotionBed): EmotionThemeKey =>
  bed.slice(EMOTION_BED_PREFIX.length) as EmotionThemeKey;

export type EmotionScores = Record<EmotionScoreKey, number>;

export const emptyEmotions = (): EmotionScores => ({ joy: 0, sadness: 0, excitement: 0, fear: 0 });

export function clampEmotionScores(raw: Partial<Record<EmotionScoreKey, number>> | null | undefined): EmotionScores {
  const out = emptyEmotions();
  for (const key of EMOTION_SCORE_KEYS) {
    const v = raw?.[key];
    out[key] = typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(100, Math.round(v))) : 0;
  }
  return out;
}

/** Min–max normalize each axis across the book so the book's extremes become 0 and 100. */
export function normalizeEmotionsBookWide(scores: EmotionScores[]): EmotionScores[] {
  if (!scores.length) return scores;
  const mins = emptyEmotions();
  const maxs = emptyEmotions();
  for (const key of EMOTION_SCORE_KEYS) {
    mins[key] = Math.min(...scores.map((s) => s[key]));
    maxs[key] = Math.max(...scores.map((s) => s[key]));
  }
  return scores.map((s) => {
    const out = emptyEmotions();
    for (const key of EMOTION_SCORE_KEYS) {
      const span = maxs[key] - mins[key];
      out[key] = span <= 0 ? 50 : Math.round((100 * (s[key] - mins[key])) / span);
    }
    return out;
  });
}

/** Play an emotion variant when its score is clearly leading; otherwise the base theme. */
export const EMOTION_PLAY_THRESHOLD = 40;

/**
 * Pick which theme variant to play.
 * If arousal (`excitement`) leads, valence comes from joy vs fear:
 * joy ≥ fear → bright; otherwise dark.
 */
export function dominantEmotion(scores: EmotionScores | null | undefined): EmotionThemeKey | null {
  if (!scores) return null;
  let best: EmotionScoreKey | null = null;
  let bestVal = -1;
  for (const key of EMOTION_SCORE_KEYS) {
    if (scores[key] > bestVal) {
      bestVal = scores[key];
      best = key;
    }
  }
  if (!best || bestVal < EMOTION_PLAY_THRESHOLD) return null;
  if (best === "excitement") {
    return scores.joy >= scores.fear ? "excitement_bright" : "excitement_dark";
  }
  return best;
}

export function emotionScoreCatalogPrompt() {
  return EMOTION_SCORE_KEYS.map((k) => `- ${k}: ${EMOTION_SCORE_LABELS[k]}`).join("\n");
}

/** @deprecated Use emotionScoreCatalogPrompt for scene scoring. */
export function emotionCatalogPrompt() {
  return emotionScoreCatalogPrompt();
}

export function emotionThemeCatalogPrompt() {
  return EMOTION_THEME_KEYS.map((k) => `- ${k}: ${EMOTION_LABELS[k]}`).join("\n");
}

/**
 * Hard musical colour appended at generation time so each track stays tied to
 * its emotion even if the director prompt is soft.
 */
export const EMOTION_MUSIC_DIRECTIVES: Record<EmotionThemeKey, string> = {
  joy: "From bar 1 this is a different arrangement than the calm theme: warmer major, slightly lifted lead, open relieved colour. Same world/leitmotif idea, not a recolour of the lullaby. Never grief, never thrill-chase.",
  sadness: "From bar 1 this is a different arrangement: slower, sparser, exposed minor line. Same world/leitmotif idea transformed, not the calm theme with a late sad bar. Never triumphant, never high-pulse.",
  excitement_bright:
    "From bar 1 a higher pulse and brighter lead than the calm theme (eager, playful, approaching triumph). Same world/leitmotif idea rewritten, not a 20-second tint. Never menace, never horror.",
  excitement_dark:
    "From bar 1 urgent unresolved minor and compressed rhythm — a chase colour, not the calm theme. Same world/leitmotif idea rewritten. Never cheer, never lullaby texture.",
  fear: "From bar 1 cold thin texture and anxious hush — shadowed, fragmented. Same world/leitmotif idea rewritten, not a warm theme with a late scare. Never bright thrill, never warm joy.",
};

/** Extra negative-prompt fragments per emotion, merged into the track request. */
export const EMOTION_MUSIC_EXCLUDES: Record<EmotionThemeKey, string> = {
  joy: "identical to main theme, late mood shift, grief, dread, horror, menace, tense suspense, dark urgency",
  sadness: "identical to main theme, late mood shift, triumphant fanfare, cheerful bounce, high-pulse thrill, playful energy",
  excitement_bright: "identical to main theme, late mood shift, menacing, horror, dread, dark suspense, cold threat, gloomy minor dread",
  excitement_dark: "identical to main theme, late mood shift, lullaby, triumphant, cheerful, playful, bright major celebration, happy fanfare",
  fear: "identical to main theme, late mood shift, warm lullaby, cheerful, triumphant, warm joy, playful bounce, bright celebration",
};

/** Forced onto every emotion-plan chunk so ElevenLabs cannot clone the calm theme. */
export const EMOTION_PLAN_STYLES: Record<EmotionThemeKey, string[]> = {
  joy: [
    "emotion locked from first bar",
    "distinct from calm theme",
    "warm major colour",
    "lifted happy lead",
    "open relieved harmony",
    "gentle brighter pulse",
  ],
  sadness: [
    "emotion locked from first bar",
    "distinct from calm theme",
    "exposed minor solo",
    "slower sparse texture",
    "grieving colour",
    "thin intimate line",
  ],
  excitement_bright: [
    "emotion locked from first bar",
    "distinct from calm theme",
    "faster eager pulse",
    "playful ostinato",
    "bright lifted lead",
    "positive momentum",
  ],
  excitement_dark: [
    "emotion locked from first bar",
    "distinct from calm theme",
    "urgent unresolved minor",
    "compressed chase rhythm",
    "dark tension ostinato",
    "not a lullaby",
  ],
  fear: [
    "emotion locked from first bar",
    "distinct from calm theme",
    "cold thin drone",
    "fragmented anxious motif",
    "high quiet dread",
    "shadowed hush",
  ],
};

export const EMOTION_PLAN_NEGATIVES: Record<EmotionThemeKey, string[]> = {
  joy: ["identical to main theme", "delayed emotional colour", "grief", "dread", "minor lament"],
  sadness: ["identical to main theme", "delayed emotional colour", "bright fanfare", "playful bounce"],
  excitement_bright: ["identical to main theme", "delayed emotional colour", "menace", "horror drone"],
  excitement_dark: ["identical to main theme", "delayed emotional colour", "lullaby", "cheerful major"],
  fear: ["identical to main theme", "delayed emotional colour", "warm lullaby", "bright celebration"],
};

const CALM_THEME_STYLE =
  /warm boarding|gentle harp|celesta sparkle|whimsical boarding|pastoral harmony|storybook warmth|calm reading|soft string pad|boarding-school warmth/i;

function uniqueStyles(styles: string[]) {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of styles) {
    const s = raw.trim();
    if (!s) continue;
    const key = s.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
  }
  return out;
}

/** Rewrite a stored emotion plan so colour is immediate and not a clone of the calm theme. */
export function tintEmotionPlan<
  T extends { positiveStyles: string[]; negativeStyles?: string[]; contextAdherence?: "low" | "medium" | "high" },
>(plan: { chunks: T[] }, emotion: EmotionThemeKey): { chunks: T[] } {
  const stripCalm =
    emotion === "sadness" || emotion === "fear" || emotion === "excitement_dark";
  return {
    chunks: plan.chunks.map((chunk, i) => ({
      ...chunk,
      contextAdherence: i === 0 ? "high" : "medium",
      positiveStyles: uniqueStyles([
        ...EMOTION_PLAN_STYLES[emotion],
        ...chunk.positiveStyles.filter((s) => (stripCalm ? !CALM_THEME_STYLE.test(s) : true)),
      ]).slice(0, 50),
      negativeStyles: uniqueStyles([
        ...EMOTION_PLAN_NEGATIVES[emotion],
        ...(chunk.negativeStyles ?? []),
      ]).slice(0, 50),
    })),
  };
}

/** Build the final music prompt sent to the provider for one emotion variant. */
export function emotionGenerationPrompt(basePrompt: string, emotion: EmotionThemeKey) {
  return `${basePrompt.trim()} Emotion colour (${emotion} / ${EMOTION_LABELS[emotion]}): ${EMOTION_MUSIC_DIRECTIVES[emotion]}`;
}

export function emotionGenerationNegative(baseNegative: string, emotion: EmotionThemeKey) {
  const base = baseNegative.trim().replace(/,?\s*$/, "");
  return `${base}, ${EMOTION_MUSIC_EXCLUDES[emotion]}`;
}
