export const models = {
  /** Profile, chunk summaries and scenes; Flash's 1M-token context holds a whole book. */
  sceneAnalysis: process.env.MODEL_SCENE ?? "google/gemini-3.8-flash",
  musicDirector: process.env.MODEL_MUSIC_DIRECTOR ?? "anthropic/claude-sonnet-5",
  ocr: process.env.MODEL_OCR ?? process.env.MODEL_SCENE ?? "google/gemini-3.8-flash",
} as const;

/**
 * Hidden "thinking" tokens are billed as output and dominated cost in tests.
 * Gemini only honours its own thinkingConfig (the portable `reasoning` option
 * is ignored through the Gateway), so options are sent for both Google routes.
 */
export type ThinkingLevel = "low" | "high" | "default";

export function thinkingOptions(level: ThinkingLevel) {
  if (level === "default") return undefined;
  const google = { thinkingConfig: { thinkingLevel: level } };
  return { google, vertex: google };
}

export const thinking = {
  profile: "low",
  chapters: "low",
  hyphens: "low",
  scenes: "low",
  soundIdentity: "default",
  ocr: "low",
} as const satisfies Record<string, ThinkingLevel>;
