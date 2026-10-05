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
  joy: "Warm, open, gently happy colour; soft lift in harmony; calm reading underscore for relief or warmth — never energetic thrill, never grief.",
  sadness: "Lower energy, tender or grieving minor colour, sparse soft texture — never triumphant, never high-pulse excitement.",
  excitement_bright:
    "Slightly higher pulse than the base theme with POSITIVE valence: eager anticipation, playful thrill or soft triumph approaching. Brighter harmony. Never menacing, never horror, never dread.",
  excitement_dark:
    "Slightly higher pulse than the base theme with NEGATIVE valence: tense suspense, uneasy urgency, dread approaching. Unresolved harmony. Never celebratory, never cheerful, never major fanfare.",
  fear: "Thin shadowed texture, anxious quiet dynamics, threat and unease. Colder and less forward-driving than dark excitement — never bright thrill, never warm joy.",
};

/** Extra negative-prompt fragments per emotion, merged into the track request. */
export const EMOTION_MUSIC_EXCLUDES: Record<EmotionThemeKey, string> = {
  joy: "grief, dread, horror, menace, tense suspense, dark urgency",
  sadness: "triumphant fanfare, cheerful bounce, high-pulse thrill, playful energy",
  excitement_bright: "menacing, horror, dread, dark suspense, cold threat, gloomy minor dread",
  excitement_dark: "triumphant, cheerful, playful, bright major celebration, happy fanfare",
  fear: "cheerful, triumphant, warm joy, playful bounce, bright celebration",
};

/** Build the final music prompt sent to the provider for one emotion variant. */
export function emotionGenerationPrompt(basePrompt: string, emotion: EmotionThemeKey) {
  return `${basePrompt.trim()} Emotion colour (${emotion} / ${EMOTION_LABELS[emotion]}): ${EMOTION_MUSIC_DIRECTIVES[emotion]}`;
}

export function emotionGenerationNegative(baseNegative: string, emotion: EmotionThemeKey) {
  const base = baseNegative.trim().replace(/,?\s*$/, "");
  return `${base}, ${EMOTION_MUSIC_EXCLUDES[emotion]}`;
}
