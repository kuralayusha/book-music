# Book Music

Upload a book and read it with a soundtrack made for it: a main theme, emotional
variations of that theme, and the ambient sound of each place, changing as the
story moves from scene to scene.

A Next.js web app with a SwiftUI iOS reader. The interface of the web app and the
design notes in `docs/` are in Turkish.

## What it does

- Reads TXT, RTF, DOCX and PDF files, with OCR for scanned PDFs.
- Splits the book into paragraphs and verifies that they rebuild the extracted text.
- Uses language models to find chapters, scenes, major places, weather and emotional tone.
- Writes a musical identity for the book, then generates theme music and ambience.
- Plays music, place and weather layers with crossfades while you read.
- Optionally indexes characters so you can chat with them about the books you uploaded.
- Records the tokens, duration and cost of every AI call.

## How it works

```
upload ─► Supabase Storage
             │
             ▼
 text run:   parse ─► paragraphs ─► integrity ─► hyphens ─► chapters ─► profile ─► scenes ─► locations
 audio run:  sound identity ─► theme │ emotion themes │ ambience
             │
             ▼
 Postgres (RLS) + private audio bucket ─► web reader (Web Audio) / iOS reader (AVFoundation)
```

**Text is stored once; everything else points at it.** Paragraphs are numbered rows.
Scenes are ranges of paragraph numbers, so the model returns positions, not the book.
After the integrity check, a separate step repairs words broken by line-end hyphens.

**Long jobs are resumable.** Each pipeline step runs as a durable
[Vercel Workflow](https://vercel.com/docs/workflow) step in time slices. Finished
model calls are checkpointed.

**Audio is layered.** A director stage turns the book profile into composition plans
and ambience prompts. ElevenLabs renders them. Common ambience beds are shared
between books.

| Path | Contents |
|---|---|
| `app/` | Pages, API routes, server actions |
| `lib/ingest/` | File parsers, OCR, paragraph splitting |
| `lib/pipeline/` | Pipeline steps and runner |
| `lib/ai/` | Prompts, schemas, model calls, music director |
| `lib/audio/` | Music and sound-effect generation and storage |
| `workflows/` | Durable workflow definition |
| `supabase/migrations/` | Database schema, storage buckets, RLS policies |
| `mobile/` | SwiftUI iOS app |
| `eval/` | Scene-detection scoring against a hand-annotated sample |

## Setup

You need Node.js 22+, a [Supabase](https://supabase.com) project, a
[Vercel AI Gateway](https://vercel.com/docs/ai-gateway) key and, for audio, an
[ElevenLabs](https://elevenlabs.io) key.

1. Install dependencies:

   ```bash
   npm install
   ```

2. Create the database. Run the files in `supabase/migrations/` **in order** in the
   Supabase SQL editor. They create the tables, the RLS policies and the two private
   storage buckets. All objects are prefixed with `book_music_` / `book-music-`.

3. Create your environment file and fill it in:

   ```bash
   cp .env.example .env.local
   ```

4. Start the app and open <http://localhost:3000>:

   ```bash
   npm run dev
   ```

## Environment variables

| Variable | Required | Where to get it / what it does |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | yes | Supabase → Project Settings → API: project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | yes | Same page: publishable (anon) key. Safe for the browser |
| `SUPABASE_SECRET_KEY` | yes | Same page: secret (service role) key. **Server only**, it bypasses RLS |
| `AI_GATEWAY_API_KEY` | yes | Vercel → AI Gateway → API keys. Used for all language model calls |
| `ELEVENLABS_API_KEY` | for audio | <https://elevenlabs.io/app/settings/api-keys> |
| `MODEL_SCENE` | no | Model for profile, chapters and scenes |
| `MODEL_MUSIC_DIRECTOR` | no | Model for the musical identity |
| `MODEL_OCR` | no | Model for scanned PDFs; must accept PDF input |
| `MODEL_EMBEDDING` | no | Embedding model for character search |
| `MODEL_CHARACTER_CHAT` | no | Model for character chat |
| `PIPELINE_SLICE_MS` | no | Length of one pipeline time slice, to test resuming locally |

Defaults for the models are in `lib/ai/models.ts`. Never commit `.env.local`.

### iOS app

1. Copy `mobile/book-music/book-music/Config/LocalConfig.example.plist` to
   `LocalConfig.plist` in the same folder.
2. Set `API_BASE_URL` (your deployment of the web app), `SUPABASE_URL` and
   `SUPABASE_PUBLISHABLE_KEY`. The file is git-ignored.
3. Open `mobile/book-music/book-music.xcodeproj`, choose your signing team and run.

## Before you deploy it publicly

This is a working prototype, not a hardened service.

- Every upload, audio run and chat message spends **your** AI credits. There are no
  quotas or rate limits. Disable new sign-ups in Supabase, or add limits first.
- The logs page shows the balance of the AI Gateway account to signed-in users.
- Only upload books you have the right to use.

## Scripts

| Command | Does |
|---|---|
| `npm run dev` | Development server |
| `npm run build` | Production build |
| `npm run lint` | ESLint |
| `npm run eval` | Score scene detection against `eval/gold/` |

## License

[MIT](LICENSE)
