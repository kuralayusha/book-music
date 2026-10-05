-- MVP 3: mood palette (cues), OCR, durable workflow runs, per-user queue, realtime progress

alter table public.book_music_books add column music_palette jsonb;

alter table public.book_music_books drop constraint book_music_books_status_check;
alter table public.book_music_books
  add constraint book_music_books_status_check
  check (status in ('uploaded', 'queued', 'processing', 'ready', 'failed'));

alter table public.book_music_audio_tracks drop constraint book_music_audio_tracks_kind_check;
alter table public.book_music_audio_tracks
  add constraint book_music_audio_tracks_kind_check check (kind in ('theme', 'cue', 'ambience'));
alter table public.book_music_audio_tracks add column cue text;
alter table public.book_music_audio_tracks
  add constraint book_music_audio_tracks_cue_check check (kind <> 'cue' or cue is not null);

alter table public.book_music_ai_calls drop constraint book_music_ai_calls_operation_check;
alter table public.book_music_ai_calls
  add constraint book_music_ai_calls_operation_check
  check (operation in ('generateText', 'embedMany', 'generateMusic', 'generateSfx', 'generateCue', 'ocr'));

alter table public.book_music_pipeline_runs add column workflow_run_id text;

create index book_music_books_queued_idx on public.book_music_books (user_id, created_at)
  where status = 'queued';

-- Live progress: select-own RLS policies already scope the change stream per user.
alter publication supabase_realtime
  add table public.book_music_pipeline_steps, public.book_music_pipeline_runs, public.book_music_books;
