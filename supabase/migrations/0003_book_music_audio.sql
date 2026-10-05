-- MVP 2: theme music, ambience beds, audio pipeline runs

alter table public.book_music_books add column music_identity jsonb;

alter table public.book_music_pipeline_runs
  add column kind text not null default 'text' check (kind in ('text', 'audio'));

alter table public.book_music_ai_calls drop constraint book_music_ai_calls_operation_check;
alter table public.book_music_ai_calls
  add constraint book_music_ai_calls_operation_check
  check (operation in ('generateText', 'embedMany', 'generateMusic', 'generateSfx'));
alter table public.book_music_ai_calls drop constraint book_music_ai_calls_cost_source_check;
alter table public.book_music_ai_calls
  add constraint book_music_ai_calls_cost_source_check
  check (cost_source in ('gateway', 'estimated', 'price_table'));

-- Generated audio. scope = 'global' rows (shared ambience beds) are reused by
-- every book; user_id / book_id then only record who triggered the generation.
create table public.book_music_audio_tracks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  book_id uuid references public.book_music_books on delete set null,
  scope text not null default 'book' check (scope in ('book', 'global')),
  kind text not null check (kind in ('theme', 'ambience')),
  bed text,
  prompt text not null,
  negative_prompt text,
  provider text not null,
  model text not null,
  request_id text,
  storage_path text,
  mime_type text,
  bytes int,
  duration_ms int,
  cost_usd numeric(12, 6),
  status text not null default 'running' check (status in ('running', 'ready', 'failed')),
  selected boolean not null default false,
  error text,
  meta jsonb not null default '{}',
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  check (kind <> 'ambience' or bed is not null),
  check (scope = 'book' or kind = 'ambience')
);
create index book_music_audio_tracks_book_idx on public.book_music_audio_tracks (book_id, kind);
create index book_music_audio_tracks_user_idx on public.book_music_audio_tracks (user_id);
create index book_music_audio_tracks_global_idx on public.book_music_audio_tracks (bed)
  where scope = 'global' and status = 'ready';

alter table public.book_music_audio_tracks enable row level security;
create policy "book_music_audio_tracks_select" on public.book_music_audio_tracks
  for select to authenticated
  using (scope = 'global' or (select auth.uid()) = user_id);

-- Private bucket; only the server (secret key) writes and signs URLs.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('book-music-audio', 'book-music-audio', false, 31457280,
        array['audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/ogg'])
on conflict (id) do nothing;
