/** List prices (USD) of audio models; providers don't return per-request cost. */
const PRICES: Record<string, { perRequest?: number; perSecond?: number }> = {
  "fal-ai/lyria3/pro": { perRequest: 0.08 },
  "fal-ai/elevenlabs/sound-effects/v2": { perSecond: 0.002 },
  // Creator Extra minute ≈ $0.16/min once included minutes are used.
  "elevenlabs/music_v2_5": { perSecond: 0.16 / 60 },
  // Direct SFX: 40 credits/sec; Creator ≈ $11 / 121k credits.
  "elevenlabs/sound-effects/v2": { perSecond: 40 * (11 / 121_000) },
};

export function audioCost(model: string, durationSec?: number): number | null {
  const p = PRICES[model];
  if (!p) return null;
  return (p.perRequest ?? 0) + (p.perSecond ?? 0) * (durationSec ?? 0);
}
