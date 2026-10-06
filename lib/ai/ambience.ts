import type { EmotionScores } from "./emotions";
import { clampEmotionScores } from "./emotions";

/**
 * Shared catalog beds (weather + generic place fallbacks). Major locations get
 * AI-written layer prompts instead — never hardcode book-specific textures here.
 */
export const AMBIENCE_BEDS = {
  none: { label: "Yok", hint: "Quiet rooms with no characteristic continuous sound." },
  rain_light: { label: "Hafif yağmur", hint: "Rain is falling, light or steady." },
  rain_heavy: { label: "Sağanak", hint: "Downpour or storm rain without thunder focus." },
  thunderstorm: { label: "Fırtına", hint: "Thunder and heavy rain." },
  wind: { label: "Rüzgâr", hint: "Open, windy landscape, cliffs, rooftops." },
  snowstorm: { label: "Kar fırtınası", hint: "Blizzard, howling cold wind." },
  forest_day: { label: "Gündüz orman", hint: "Woods or park by day, birds, leaves." },
  forest_night: { label: "Gece orman", hint: "Woods at night, owls, insects." },
  jungle: { label: "Tropik orman", hint: "Dense humid jungle." },
  countryside: { label: "Kırsal", hint: "Fields, farms, village outdoors." },
  night_insects: { label: "Gece böcekleri", hint: "Warm night outdoors, crickets." },
  ocean_waves: { label: "Deniz dalgaları", hint: "Beach, seaside, coast." },
  ship_at_sea: { label: "Gemide deniz", hint: "On a ship: creaking hull, water, wind." },
  river_stream: { label: "Dere/nehir", hint: "Next to flowing water." },
  harbor: { label: "Liman", hint: "Docks, gulls, moored boats." },
  city_street: { label: "Şehir caddesi", hint: "Busy street with traffic and passers-by." },
  city_night: { label: "Gece şehir", hint: "City at night, distant traffic." },
  market_bustle: { label: "Pazar kalabalığı", hint: "Bazaar, market, fair." },
  crowd_murmur: { label: "Kalabalık uğultusu", hint: "Many people talking indistinctly: meeting room, hall, waiting room, party." },
  cafe_restaurant: { label: "Kafe/restoran", hint: "Cafe or restaurant with cutlery and chatter." },
  tavern: { label: "Meyhane/han", hint: "Tavern, pub, inn common room." },
  classroom: { label: "Sınıf", hint: "School classroom or corridor full of students." },
  office_busy: { label: "Kalabalık ofis", hint: "Open-plan office, phones, keyboards." },
  hospital: { label: "Hastane", hint: "Ward or corridor with monitors and quiet bustle." },
  train_interior: { label: "Tren içi", hint: "Inside a moving train, rails rhythm." },
  subway: { label: "Metro", hint: "Metro platform or carriage." },
  car_interior: { label: "Araba içi", hint: "Inside a moving car." },
  airplane_cabin: { label: "Uçak kabini", hint: "Inside an aircraft in flight." },
  fireplace: { label: "Şömine", hint: "A fire burns in the room." },
  campfire: { label: "Kamp ateşi", hint: "Outdoor fire at night." },
  machinery: { label: "Makine/fabrika", hint: "Factory, engine room, workshop." },
  battle_distant: { label: "Uzak savaş", hint: "Battle raging in the distance." },
  cave: { label: "Mağara", hint: "Cave, underground, dripping water." },
  dungeon: { label: "Zindan", hint: "Dungeon, crypt, stone cellar." },
  cathedral: { label: "Katedral/cami", hint: "Large stone worship hall with reverb." },
  spaceship: { label: "Uzay gemisi", hint: "Spaceship or station hum." },
  magical: { label: "Büyülü ortam", hint: "Explicitly enchanted/otherworldly space with an audible magical presence." },
  desert: { label: "Çöl", hint: "Desert wind and sand." },
} as const;

export type AmbienceBed = keyof typeof AMBIENCE_BEDS;

/** Weather is its own layer, mixed on top of the place's beds. */
export const WEATHER_KEYS = ["none", "rain_light", "rain_heavy", "thunderstorm", "wind", "snowstorm"] as const;
export type Weather = (typeof WEATHER_KEYS)[number];
const WEATHER_SET = new Set<string>(WEATHER_KEYS);

/** Catalog beds usable as scene fallbacks; weather excluded. */
export const PLACE_BED_KEYS = (Object.keys(AMBIENCE_BEDS) as AmbienceBed[]).filter(
  (k) => k === "none" || !WEATHER_SET.has(k),
) as [AmbienceBed, ...AmbienceBed[]];

export const MAX_PLACE_LAYERS = 3;

/** ElevenLabs SFX text limit. */
export const SFX_PROMPT_MAX = 450;
/** Max chars for the AI-written base before the loop-style suffix is appended. */
export const SFX_PROMPT_BODY_MAX = 360;

export const WEATHER_LABELS: Record<Weather, string> = {
  none: "Yok",
  rain_light: "Hafif yağmur",
  rain_heavy: "Sağanak",
  thunderstorm: "Fırtına",
  wind: "Rüzgâr",
  snowstorm: "Kar fırtınası",
};

export function placeBedCatalogPrompt() {
  return PLACE_BED_KEYS.map((k) => `- ${k}: ${AMBIENCE_BEDS[k].hint}`).join("\n");
}

export type SoundBed = Exclude<AmbienceBed, "none">;

/** Book-specific AI layer: loc:{slug}:{index} */
export const LOCATION_BED_PREFIX = "loc:";
export type LocationBed = `${typeof LOCATION_BED_PREFIX}${string}`;
export type BedKey = SoundBed | LocationBed;

export const layerBed = (slug: string, index: number): LocationBed => `${LOCATION_BED_PREFIX}${slug}:${index}`;

export const isLocationBed = (bed: string): bed is LocationBed => bed.startsWith(LOCATION_BED_PREFIX);

/** Parse loc:slug:index (new) or loc:slug (legacy monolith). */
export function parseLocationBed(bed: string): { slug: string; index: number | null } | null {
  if (!isLocationBed(bed)) return null;
  const rest = bed.slice(LOCATION_BED_PREFIX.length);
  const m = /^([a-z0-9_]+):(\d+)$/.exec(rest);
  if (m) return { slug: m[1], index: Number(m[2]) };
  if (/^[a-z0-9_]+$/.test(rest)) return { slug: rest, index: null };
  return null;
}

export type LocationLayer = { bed: LocationBed; prompt: string };

export const ambienceLabel = (bed: string, layerLabels?: ReadonlyMap<string, string>) => {
  if (isLocationBed(bed)) return layerLabels?.get(bed) ?? bed.slice(LOCATION_BED_PREFIX.length).replace(/:/g, " · ");
  return AMBIENCE_BEDS[bed as AmbienceBed]?.label ?? bed;
};

/** Stored per scene in `book_music_scenes.analysis`. */
export type SceneInfo = {
  version: 2 | 3;
  location: string;
  locationName: string;
  locationType: string;
  indoor: boolean;
  /** Closest catalog bed; fallback when the place has no AI layers. */
  bed: AmbienceBed;
  weather: Weather;
  emotions?: EmotionScores;
  summary: string;
};

export const OTHER_LOCATION = "other";

export function asSceneInfo(analysis: unknown): SceneInfo | null {
  const a = analysis as Partial<SceneInfo> | null;
  if (!a || (a.version !== 2 && a.version !== 3)) return null;
  if (a.version === 3) {
    return { ...(a as SceneInfo), emotions: clampEmotionScores(a.emotions) };
  }
  return a as SceneInfo;
}

/**
 * Chore / appliance / alarm / event sounds. They must never loop under reading:
 * a vacuum at Privet Drive would play through a quiet street conversation too.
 * Keep original layer indexes when skipping so existing `loc:slug:i` tracks stay aligned.
 */
const IRRITATING_AMBIENCE_RE =
  /\b(?:vacuum(?:ing)?(?:[ -]?cleaner)?|hoover(?:ing)?|carpet[ -]?cleaner|shop[ -]?vac|blender|food[ -]?processor|garbage[ -]?disposal|waste[ -]?disposal|dishwasher|washing[ -]?machine|tumble[ -]?dryer|clothes[ -]?dryer|spin[ -]?cycle|laundry[ -]?machine|(?:hair|blow)[ -]?dryers?|(?:stand|hand|kitchen|food)[ -]?mixer|juicer|pressure[ -]?washer|lawn[ -]?mowers?|leaf[ -]?blowers?|hedge[ -]?trimmers?|strimmer|weed[ -]?whacker|chainsaws?|jackhammers?|circular[ -]?saws?|angle[ -]?grinders?|power[ -]?(?:drill|tool|saw)|impact[ -]?driver|pneumatic[ -]?drill|smoke[ -]?alarm|fire[ -]?alarm|car[ -]?alarm|burglar[ -]?alarm|door[ -]?bells?|buzzers?|(?:tele)?phone[ -]?ring(?:ing)?|ringtones?|alarm[ -]?clocks?|\bsirens?\b|televisions?|\btvs?\b|talk[ -]?radio|radio[ -]?(?:announcer|playing|speech)|dogs?[ -]?bark(?:ing)?|barking[ -]?dogs?|crying[ -]?bab(?:y|ies)|baby[ -]?cry(?:ing)?|screaming|kettle[ -]?whistle|microwave[ -]?beeps?|(?:domestic|household|kitchen)[ -]?appliances?)\b/i;

export function isIrritatingAmbiencePrompt(text: string): boolean {
  return IRRITATING_AMBIENCE_RE.test(text);
}

/** Drop hijacking chore/event layers; keep array order for persistence. */
export function sanitizeAmbienceLayerPrompts(prompts: readonly string[]): string[] {
  return prompts.filter((p) => p.trim().length >= 8 && !isIrritatingAmbiencePrompt(p));
}

export const QUIET_PLACE_FALLBACK =
  "soft quiet room tone, still air, faint distant hush, no machines, no speech";

export function sanitizeMagicalAmbiencePrompt(prompt: string | null | undefined): string | null {
  if (!prompt?.trim()) return null;
  if (isIrritatingAmbiencePrompt(prompt)) return null;
  return prompt.trim();
}

/** Replace chore/event layers; if none remain, keep a soft room-tone so the place still has a bed. */
export function sanitizeLocationSounds<T extends { slug: string; layers: string[] }>(entries: readonly T[]): T[] {
  return entries.map((s) => {
    const layers = sanitizeAmbienceLayerPrompts(s.layers);
    return { ...s, layers: layers.length ? layers : [QUIET_PLACE_FALLBACK] };
  });
}

/** sound_layers jsonb: string[] of AI SFX prompts, or legacy catalog key arrays (ignored). */
export function parseSoundLayerPrompts(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    let text: string | null = null;
    if (typeof item === "string") text = item.trim();
    else if (item && typeof item === "object" && typeof (item as { prompt?: unknown }).prompt === "string") {
      text = (item as { prompt: string }).prompt.trim();
    }
    if (!text || text.length < 8) continue;
    // Skip legacy catalog-key-only entries (snake_case single tokens).
    if (/^[a-z][a-z0-9_]*$/.test(text) && text in AMBIENCE_BEDS) continue;
    out.push(text.slice(0, SFX_PROMPT_BODY_MAX));
    if (out.length >= MAX_PLACE_LAYERS) break;
  }
  return out;
}

export function locationLayersFromPrompts(slug: string, prompts: readonly string[]): LocationLayer[] {
  return prompts.flatMap((prompt, i) => {
    if (i >= MAX_PLACE_LAYERS || isIrritatingAmbiencePrompt(prompt)) return [];
    return [{ bed: layerBed(slug, i), prompt: prompt.slice(0, SFX_PROMPT_BODY_MAX) }];
  });
}

/**
 * What plays under a scene: AI location layers when present, else catalog bed, plus weather.
 */
export function sceneLayers(
  info: SceneInfo | null,
  locationLayers: ReadonlyMap<string, readonly LocationLayer[]> = new Map(),
) {
  if (!info) return { beds: [] as BedKey[], weather: null as SoundBed | null };
  let beds: BedKey[] = [];
  if (info.location !== OTHER_LOCATION) {
    const recipe = locationLayers.get(info.location);
    if (recipe?.length) beds = recipe.map((l) => l.bed);
  }
  if (!beds.length && info.bed !== "none" && AMBIENCE_BEDS[info.bed] && !WEATHER_SET.has(info.bed)) {
    beds = [info.bed as SoundBed];
  }
  const weather = info.weather !== "none" && WEATHER_SET.has(info.weather) ? (info.weather as SoundBed) : null;
  return { beds, weather };
}

const SFX_STYLE = "seamless loop, steady and even, no sudden or one-off sounds, no music, no speech";

/**
 * Fixed prompts only for shared catalog / weather. Book places use AI prompts.
 */
export const AMBIENCE_SFX: Record<SoundBed, { prompt: string; shared: boolean }> = {
  rain_light: { prompt: "gentle steady light rain falling on leaves and rooftops", shared: true },
  rain_heavy: { prompt: "heavy continuous downpour, dense rain on roofs and streets", shared: true },
  thunderstorm: { prompt: "heavy rain with soft distant rolling thunder, no close thunder cracks", shared: true },
  wind: { prompt: "steady wind blowing across an open landscape, soft gusts", shared: true },
  snowstorm: { prompt: "howling cold blizzard wind with blowing snow", shared: true },
  forest_day: { prompt: "calm daytime forest, distant soft birdsong, rustling leaves", shared: true },
  forest_night: { prompt: "quiet forest at night, soft crickets, faint distant owl, light breeze", shared: true },
  jungle: { prompt: "dense humid tropical jungle, insects and distant birds, soft continuous texture", shared: true },
  countryside: { prompt: "peaceful countryside fields, light breeze, faint distant birds", shared: true },
  night_insects: { prompt: "warm summer night, steady crickets and cicadas", shared: true },
  ocean_waves: { prompt: "gentle ocean waves rolling onto a beach", shared: true },
  ship_at_sea: { prompt: "inside a wooden ship at sea, creaking hull, water lapping, low wind", shared: true },
  river_stream: { prompt: "gently flowing river stream over stones", shared: true },
  harbor: { prompt: "calm harbor, water lapping against docks, distant gulls, moored boats creaking", shared: true },
  city_street: { prompt: "busy city street, steady traffic and indistinct passers-by, no horns", shared: true },
  city_night: { prompt: "city at night, distant low traffic hum, quiet urban atmosphere", shared: true },
  market_bustle: { prompt: "bustling open-air market, indistinct crowd chatter, unintelligible voices", shared: true },
  crowd_murmur: { prompt: "indoor room full of people murmuring indistinctly, unintelligible low chatter", shared: true },
  cafe_restaurant: { prompt: "cafe ambience, soft indistinct chatter, gentle clinking cups and cutlery", shared: true },
  tavern: { prompt: "old tavern common room, warm indistinct chatter, wooden mugs, crackling hearth", shared: true },
  classroom: { prompt: "school classroom, soft indistinct student chatter, chairs shifting gently", shared: true },
  office_busy: { prompt: "open-plan office, soft keyboard typing, indistinct quiet conversations, air conditioning", shared: true },
  hospital: { prompt: "hospital corridor, soft distant monitor beeps, quiet indistinct bustle, ventilation hum", shared: true },
  train_interior: { prompt: "inside a moving train, rhythmic rails clatter, low carriage rumble", shared: true },
  subway: { prompt: "inside a moving subway carriage, steady rail rumble and wheel hum", shared: true },
  car_interior: { prompt: "inside a moving car on a highway, steady engine and road noise", shared: true },
  airplane_cabin: { prompt: "airplane cabin in flight, steady low jet engine drone", shared: true },
  fireplace: { prompt: "cozy fireplace, soft continuous crackling fire", shared: true },
  campfire: { prompt: "outdoor campfire at night, crackling fire, faint night breeze", shared: true },
  machinery: { prompt: "factory floor, steady rhythmic machinery hum, no alarms", shared: true },
  battle_distant: { prompt: "distant battle far away, muffled rumble and faint indistinct clashes", shared: true },
  cave: { prompt: "inside a cave, slow water drips with reverb, low airy resonance", shared: true },
  dungeon: { prompt: "stone dungeon, low damp drone, distant water drips, faint draft", shared: true },
  cathedral: { prompt: "large empty stone cathedral, soft reverberant room tone, faint distant footsteps", shared: true },
  spaceship: { prompt: "spaceship interior, steady low engine hum and soft electronic room tone", shared: true },
  magical: { prompt: "ethereal enchanted atmosphere, soft shimmering airy textures", shared: false },
  desert: { prompt: "open desert, steady dry wind with blowing sand", shared: true },
};

/** Append loop style and enforce the provider character limit. */
export function sfxPrompt(base: string) {
  const body = base.trim().slice(0, SFX_PROMPT_BODY_MAX);
  const full = `${body}, ${SFX_STYLE}`;
  return full.length <= SFX_PROMPT_MAX ? full : full.slice(0, SFX_PROMPT_MAX);
}
