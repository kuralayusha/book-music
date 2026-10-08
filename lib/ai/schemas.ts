import { z } from "zod";
import {
  isIrritatingAmbiencePrompt,
  MAX_PLACE_LAYERS,
  PLACE_BED_KEYS,
  SFX_PROMPT_BODY_MAX,
  WEATHER_KEYS,
} from "./ambience";
import { EMOTION_THEME_KEYS } from "./emotions";

export const MajorLocation = z.object({
  slug: z.string().describe("snake_case ascii id, e.g. 'hogwarts_library'"),
  name: z.string(),
  type: z.string().describe("forest, house, street, school, library, train, castle, spaceship..."),
  description: z.string().describe("One sentence about what the place is like, especially how it would sound"),
});
export type MajorLocation = z.infer<typeof MajorLocation>;

export const BookProfile = z.object({
  language: z.string().describe("ISO 639-1 code of the book's language, e.g. 'tr' or 'en'"),
  genre: z.array(z.string()),
  era: z
    .string()
    .describe("Time and place setting, e.g. '1920s Istanbul' or 'far future'. Explicit dates in the text win over impressions."),
  world: z.object({
    fantastical: z.boolean(),
    rules: z.string().describe("Rules of the world: magic, technology, society"),
  }),
  tone: z.array(z.string()),
  mainCharacters: z.array(z.object({ name: z.string(), role: z.string() })),
  majorLocations: z
    .array(MajorLocation)
    .describe("8-15 places where much of the book happens and that each have a distinct sound world; fewer for short books"),
  centralTheme: z.string(),
  synopsis: z.string(),
});
export type BookProfile = z.infer<typeof BookProfile>;

/** Profiles written before majorLocations called the list recurringLocations. */
export function majorLocationsOf(profile: unknown): MajorLocation[] {
  const p = profile as { majorLocations?: MajorLocation[]; recurringLocations?: MajorLocation[] } | null;
  return p?.majorLocations ?? p?.recurringLocations ?? [];
}

export const ChunkSummary = z.object({
  summary: z.string(),
  locations: z.array(z.object({ name: z.string(), type: z.string(), description: z.string(), scenes: z.number().int() })),
  characters: z.array(z.string()),
});
export type ChunkSummary = z.infer<typeof ChunkSummary>;

export const SceneSlice = z.object({
  startParagraph: z.number().int().describe("Paragraph id where the scene starts"),
  reason: z.string().describe("Short explanation of what changes at this boundary"),
  location: z.string().describe('Slug of one of the MAJOR LOCATIONS, or "other"'),
  otherLocationName: z.string().nullable().describe('Name of the place when location is "other"; otherwise null'),
  locationType: z.string().describe("library, train, street, forest, house..."),
  indoor: z.boolean(),
  bed: z.enum(PLACE_BED_KEYS).describe("Closest catalog sound bed for the place; 'none' for quiet places"),
  weather: z.enum(WEATHER_KEYS).describe("Audible weather during the scene; 'none' unless the text says so"),
  emotions: z.object({
    joy: z.number().min(0).max(100).describe("Happiness / warmth / relief for the reader in THIS book"),
    sadness: z.number().min(0).max(100).describe("Grief / tenderness / loss for the reader in THIS book"),
    excitement: z
      .number()
      .min(0)
      .max(100)
      .describe("Arousal / pulse / anticipation (valence-neutral; joy vs fear decide bright vs dark music)"),
    fear: z.number().min(0).max(100).describe("Dread / threat / anxiety for the reader in THIS book"),
  }),
  summary: z.string().describe("1 sentence in the book's language"),
});
export type SceneSlice = z.infer<typeof SceneSlice>;

export const SceneWindow = z.object({
  firstSceneContinuesPrevious: z
    .boolean()
    .describe("True if the first paragraph of this window continues the scene from the PREVIOUS CONTEXT"),
  scenes: z.array(SceneSlice),
});
export type SceneWindow = z.infer<typeof SceneWindow>;

export const ChapterWindow = z.object({
  starts: z
    .array(z.number().int())
    .describe("Paragraph ids where a chapter (or equivalent major division) actually begins in the body"),
});
export type ChapterWindow = z.infer<typeof ChapterWindow>;

export const HyphenRepair = z.object({
  idx: z.number().int().describe("Paragraph id"),
  at: z.number().int().describe("Character offset of find inside that paragraph"),
  find: z.string().describe("Exact hyphen-split span in the paragraph"),
  replace: z.string().describe("The single joined word"),
});
export const HyphenWindow = z.object({
  repairs: z.array(HyphenRepair),
});
export type HyphenWindow = z.infer<typeof HyphenWindow>;

export const LocationSound = z.object({
  slug: z.string().describe("Slug of the location exactly as given"),
  layers: z
    .array(
      z
        .string()
        .min(12)
        .max(SFX_PROMPT_BODY_MAX)
        .describe(
          "Always-on English SFX bed for this place (room tone, distant hush). Never a chore/appliance/alarm/event such as vacuum, blender, doorbell, TV, barking",
        )
        .refine((s) => !isIrritatingAmbiencePrompt(s), {
          message:
            "SFX layer must be quiet always-on place tone, not a chore/appliance/alarm/event (no vacuum, blender, siren, doorbell, TV, barking)",
        }),
    )
    .min(1)
    .max(MAX_PLACE_LAYERS)
    .describe("1–3 AI-invented continuous ambient layers for this place; not catalog keys"),
});

export const CompositionChunkPlan = z.object({
  text: z
    .string()
    .min(3)
    .max(800)
    .describe(
      "ONLY a section label in [brackets] plus {instrumental} on the next line. Never sentences — ElevenLabs sings/speaks chunk text as lyrics.",
    ),
  durationMs: z
    .number()
    .int()
    .min(3_000)
    .max(120_000)
    .describe("Chunk length in ms; theme chunks should sum to about 45000"),
  positiveStyles: z
    .array(z.string())
    .min(4)
    .max(50)
    .describe("English musical styles/directions; first chunk needs ≥6–7 styles"),
  negativeStyles: z
    .array(z.string())
    .max(50)
    .describe("Styles to avoid; always include vocals, lyrics, singing, drums, drops, fade-in, fade-out, long silence"),
  contextAdherence: z.enum(["low", "medium", "high"]).optional().describe("Default high for reading underscore"),
});
export type CompositionChunkPlan = z.infer<typeof CompositionChunkPlan>;

export const CompositionPlanSchema = z.object({
  chunks: z
    .array(CompositionChunkPlan)
    .min(2)
    .max(12)
    .describe("Ordered generation chunks for ElevenLabs music_v2_5 composition_plan"),
});
export type CompositionPlanSchema = z.infer<typeof CompositionPlanSchema>;

export const EmotionTheme = z.object({
  emotion: z.enum(EMOTION_THEME_KEYS),
  prompt: z
    .string()
    .describe(
      "Studio-brief English prompt for this emotion's instrumental variant; first sentence must name the emotion and valence (e.g. positive excitement / dark suspense)",
    ),
  negativePrompt: z
    .string()
    .describe(
      "Comma-separated exclusions; always includes vocals, lyrics, singing, drums, drops; also exclude the opposite valence for this emotion",
    ),
  plan: CompositionPlanSchema.describe(
    "ElevenLabs composition plan for this emotion variant (same leitmotif family; mood colour only)",
  ),
});

export const MusicIdentity = z.object({
  genre: z.string().describe('Musical genre/style, e.g. "chamber folk", "dark orchestral ambient"'),
  instrumentation: z.array(z.string()).describe("3-6 instruments fitting the era and world"),
  tempoBpm: z.number().int().describe("Tempo, usually 60-100 for reading"),
  key: z.string().describe('e.g. "D minor"'),
  leitmotif: z.string().describe("The recurring melodic idea in words"),
  avoid: z.array(z.string()).describe("Instruments/styles that would break the world (e.g. synths in a medieval book)"),
  themePrompt: z.string().describe("Full English prompt for the calm/neutral instrumental main theme"),
  themeNegativePrompt: z.string().describe("Comma-separated things to exclude; always includes vocals, lyrics, singing"),
  themePlan: CompositionPlanSchema.describe(
    "ElevenLabs composition plan for the calm main theme; chunks should sum ~45000ms; no silent/fade intro or outro",
  ),
  emotionThemes: z
    .array(EmotionTheme)
    .length(EMOTION_THEME_KEYS.length)
    .describe("Exactly one variant for each theme key (joy, sadness, excitement_bright, excitement_dark, fear)"),
  literaryNotes: z
    .string()
    .nullable()
    .optional()
    .describe("Short literary/atmosphere brief from the analyst (English)"),
  harmonicNotes: z
    .string()
    .nullable()
    .optional()
    .describe("Short harmonic/modal mapping notes (English)"),
  magicalAmbiencePrompt: z
    .string()
    .max(SFX_PROMPT_BODY_MAX)
    .nullable()
    .describe(
      `Only when magical ambience is needed: short English continuous enchanted bed for THIS world (max ${SFX_PROMPT_BODY_MAX} chars); otherwise null`,
    )
    .refine((s) => s == null || !isIrritatingAmbiencePrompt(s), {
      message: "Magical bed must not be a chore/appliance/alarm/event sound",
    }),
  locationSounds: z
    .array(LocationSound)
    .describe("One entry for every location listed under LOCATIONS NEEDING LAYERS; AI invents short SFX layer prompts from the book"),
});
export type MusicIdentity = z.infer<typeof MusicIdentity>;

export const CharacterTier = z.enum(["protagonist", "major", "supporting", "minor"]);
export type CharacterTier = z.infer<typeof CharacterTier>;

export const CharacterAppearance = z.object({
  sceneIdx: z.number().int(),
  name: z.string().describe("Name as it appears in this part of the book"),
  aliases: z.array(z.string()).describe("Other names or nicknames used here").default([]),
  tier: CharacterTier.describe("protagonist = viewpoint/title character; major = core recurring cast; supporting = recurring but not core; minor = brief appearance"),
  role: z.string().describe("Who they are in the story, in the book's language"),
  voice: z
    .string()
    .describe("One sentence on how they speak (register, tics, language), in the book's language")
    .default(""),
  summary: z.string().describe("What THIS character experiences or learns in this scene, in the book's language. No events they are not present for."),
  quote: z.string().nullable().describe("A short verbatim line they say in this scene, or null").default(null),
});
export type CharacterAppearance = z.infer<typeof CharacterAppearance>;

export const CharacterWindow = z.object({
  appearances: z.array(CharacterAppearance),
});
export type CharacterWindow = z.infer<typeof CharacterWindow>;

export const WorkIdentity = z.object({
  canonicalTitle: z
    .string()
    .describe("Series or work name without volume number, e.g. 'Harry Potter' not the user's file title"),
  author: z.string().describe("Normalized author name if known, else empty"),
  fingerprint: z
    .string()
    .describe("Short English fingerprint: world + core cast names, for matching translations of the same work"),
});
export type WorkIdentity = z.infer<typeof WorkIdentity>;
