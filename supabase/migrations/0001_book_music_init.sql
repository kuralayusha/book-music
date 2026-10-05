-- Book Music MVP 1
-- Shared Supabase project: every object is prefixed with book_music_.

create extension if not exists vector with schema extensions;

-- ---------------------------------------------------------------------------
-- Books and content
-- ---------------------------------------------------------------------------

create table public.book_music_books (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  title text not null,
  author text,
  source_path text not null,
  source_type text not null check (source_type in ('txt', 'pdf', 'docx')),
  content_hash text,
  language text,
  status text not null default 'uploaded'
    check (status in ('uploaded', 'processing', 'ready', 'failed')),
  current_step text,
  profile jsonb,
  paragraph_count int,
  scene_count int,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index book_music_books_user_idx on public.book_music_books (user_id, created_at desc);

create table public.book_music_paragraphs (
  id bigint generated always as identity primary key,
  book_id uuid not null references public.book_music_books on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  idx int not null,
  text text not null,
  separator text not null default '',
  chapter_idx int,
  is_heading boolean not null default false,
  unique (book_id, idx)
);
create index book_music_paragraphs_user_idx on public.book_music_paragraphs (user_id);

create table public.book_music_locations (
  id uuid primary key default gen_random_uuid(),
  book_id uuid not null references public.book_music_books on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  slug text not null,
  name text not null,
  type text not null,
  description text,
  fantastical boolean not null default false,
  aliases text[] not null default '{}',
  embedding extensions.vector(768),
  unique (book_id, slug)
);
create index book_music_locations_user_idx on public.book_music_locations (user_id);

create table public.book_music_scenes (
  id uuid primary key default gen_random_uuid(),
  book_id uuid not null references public.book_music_books on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  idx int not null,
  start_paragraph int not null,
  end_paragraph int not null,
  boundary_reason text,
  location_id uuid references public.book_music_locations on delete set null,
  analysis jsonb,
  summary text,
  unique (book_id, idx)
);
create index book_music_scenes_user_idx on public.book_music_scenes (user_id);
create index book_music_scenes_location_idx on public.book_music_scenes (location_id);

create table public.book_music_reading_progress (
  user_id uuid not null references auth.users on delete cascade,
  book_id uuid not null references public.book_music_books on delete cascade,
  scene_idx int not null default 0,
  updated_at timestamptz not null default now(),
  primary key (user_id, book_id)
);
create index book_music_reading_progress_book_idx on public.book_music_reading_progress (book_id);

-- ---------------------------------------------------------------------------
-- Pipeline, AI call and event logs
-- ---------------------------------------------------------------------------

create table public.book_music_pipeline_runs (
  id uuid primary key default gen_random_uuid(),
  book_id uuid not null references public.book_music_books on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  status text not null default 'running'
    check (status in ('running', 'done', 'failed')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  error text
);
create index book_music_pipeline_runs_book_idx on public.book_music_pipeline_runs (book_id, started_at desc);
create index book_music_pipeline_runs_user_idx on public.book_music_pipeline_runs (user_id);

create table public.book_music_pipeline_steps (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.book_music_pipeline_runs on delete cascade,
  book_id uuid not null references public.book_music_books on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  step text not null,
  status text not null default 'pending'
    check (status in ('pending', 'running', 'done', 'skipped', 'failed')),
  progress real not null default 0,
  detail text,
  started_at timestamptz,
  finished_at timestamptz,
  error text,
  unique (run_id, step)
);
create index book_music_pipeline_steps_book_idx on public.book_music_pipeline_steps (book_id);
create index book_music_pipeline_steps_user_idx on public.book_music_pipeline_steps (user_id);

create table public.book_music_ai_calls (
  id uuid primary key default gen_random_uuid(),
  run_id uuid references public.book_music_pipeline_runs on delete set null,
  book_id uuid references public.book_music_books on delete set null,
  user_id uuid not null references auth.users on delete cascade,
  step text not null,
  scene_idx int,
  operation text not null check (operation in ('generateText', 'embedMany')),
  model text not null,
  provider_name text,
  generation_id text,
  status text not null default 'running'
    check (status in ('running', 'success', 'error')),
  attempt int not null default 1,
  input_tokens int,
  output_tokens int,
  reasoning_tokens int,
  cached_tokens int,
  total_tokens int,
  cost_usd numeric(12, 6),
  cost_source text check (cost_source in ('gateway', 'estimated')),
  latency_ms int,
  duration_ms int,
  finish_reason text,
  prompt_chars int,
  error text,
  meta jsonb not null default '{}',
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index book_music_ai_calls_user_idx on public.book_music_ai_calls (user_id, created_at desc);
create index book_music_ai_calls_book_idx on public.book_music_ai_calls (book_id, created_at desc);
create index book_music_ai_calls_run_idx on public.book_music_ai_calls (run_id);
create index book_music_ai_calls_pending_cost_idx on public.book_music_ai_calls (created_at)
  where cost_usd is null and status = 'success';

create table public.book_music_events (
  id bigint generated always as identity primary key,
  run_id uuid references public.book_music_pipeline_runs on delete set null,
  book_id uuid references public.book_music_books on delete set null,
  user_id uuid not null references auth.users on delete cascade,
  step text,
  level text not null default 'info' check (level in ('debug', 'info', 'warn', 'error')),
  message text not null,
  data jsonb,
  created_at timestamptz not null default now()
);
create index book_music_events_user_idx on public.book_music_events (user_id, created_at desc);
create index book_music_events_book_idx on public.book_music_events (book_id, created_at desc);
create index book_music_events_run_idx on public.book_music_events (run_id);

-- ---------------------------------------------------------------------------
-- Cost views (security_invoker: RLS of the caller applies)
-- ---------------------------------------------------------------------------

create view public.book_music_cost_by_book with (security_invoker = true) as
select
  c.user_id,
  c.book_id,
  b.title,
  count(*) as calls,
  count(*) filter (where c.status = 'error') as failed_calls,
  count(*) filter (where c.status = 'success' and c.cost_usd is null) as pending_cost_calls,
  coalesce(sum(c.input_tokens), 0) as input_tokens,
  coalesce(sum(c.output_tokens), 0) as output_tokens,
  coalesce(sum(c.cost_usd), 0) as cost_usd,
  coalesce(sum(c.duration_ms), 0) as duration_ms,
  max(c.created_at) as last_call_at
from public.book_music_ai_calls c
left join public.book_music_books b on b.id = c.book_id
group by c.user_id, c.book_id, b.title;

create view public.book_music_cost_by_step with (security_invoker = true) as
select
  user_id,
  step,
  count(*) as calls,
  count(*) filter (where status = 'error') as failed_calls,
  coalesce(sum(input_tokens), 0) as input_tokens,
  coalesce(sum(output_tokens), 0) as output_tokens,
  coalesce(sum(cost_usd), 0) as cost_usd,
  coalesce(avg(duration_ms), 0)::int as avg_duration_ms
from public.book_music_ai_calls
group by user_id, step;

create view public.book_music_cost_by_book_step with (security_invoker = true) as
select
  user_id,
  book_id,
  step,
  count(*) as calls,
  count(*) filter (where status = 'error') as failed_calls,
  coalesce(sum(input_tokens), 0) as input_tokens,
  coalesce(sum(output_tokens), 0) as output_tokens,
  coalesce(sum(cost_usd), 0) as cost_usd,
  coalesce(sum(duration_ms), 0) as duration_ms
from public.book_music_ai_calls
group by user_id, book_id, step;

create view public.book_music_cost_by_model with (security_invoker = true) as
select
  user_id,
  model,
  count(*) as calls,
  count(*) filter (where status = 'error') as failed_calls,
  coalesce(sum(input_tokens), 0) as input_tokens,
  coalesce(sum(output_tokens), 0) as output_tokens,
  coalesce(sum(cost_usd), 0) as cost_usd,
  coalesce(avg(duration_ms), 0)::int as avg_duration_ms
from public.book_music_ai_calls
group by user_id, model;

create view public.book_music_cost_daily with (security_invoker = true) as
select
  user_id,
  (created_at at time zone 'UTC')::date as day,
  count(*) as calls,
  coalesce(sum(input_tokens), 0) as input_tokens,
  coalesce(sum(output_tokens), 0) as output_tokens,
  coalesce(sum(cost_usd), 0) as cost_usd
from public.book_music_ai_calls
group by user_id, (created_at at time zone 'UTC')::date;

-- ---------------------------------------------------------------------------
-- RLS
-- Owners can read everything they own. Writes from the pipeline use the
-- secret key (bypasses RLS); users may only create/edit books and progress.
-- ---------------------------------------------------------------------------

alter table public.book_music_books enable row level security;
alter table public.book_music_paragraphs enable row level security;
alter table public.book_music_locations enable row level security;
alter table public.book_music_scenes enable row level security;
alter table public.book_music_reading_progress enable row level security;
alter table public.book_music_pipeline_runs enable row level security;
alter table public.book_music_pipeline_steps enable row level security;
alter table public.book_music_ai_calls enable row level security;
alter table public.book_music_events enable row level security;

create policy "book_music_books_select_own" on public.book_music_books
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "book_music_books_insert_own" on public.book_music_books
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "book_music_books_update_own" on public.book_music_books
  for update to authenticated using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "book_music_books_delete_own" on public.book_music_books
  for delete to authenticated using ((select auth.uid()) = user_id);

create policy "book_music_paragraphs_select_own" on public.book_music_paragraphs
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "book_music_locations_select_own" on public.book_music_locations
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "book_music_scenes_select_own" on public.book_music_scenes
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "book_music_pipeline_runs_select_own" on public.book_music_pipeline_runs
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "book_music_pipeline_steps_select_own" on public.book_music_pipeline_steps
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "book_music_ai_calls_select_own" on public.book_music_ai_calls
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "book_music_events_select_own" on public.book_music_events
  for select to authenticated using ((select auth.uid()) = user_id);

create policy "book_music_reading_progress_all_own" on public.book_music_reading_progress
  for all to authenticated using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- ---------------------------------------------------------------------------
-- Storage
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('book-music-books', 'book-music-books', false, 52428800,
        array['text/plain', 'application/pdf',
              'application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
on conflict (id) do nothing;

create policy "book_music_books_storage_select_own" on storage.objects
  for select to authenticated
  using (bucket_id = 'book-music-books'
         and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "book_music_books_storage_insert_own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'book-music-books'
              and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "book_music_books_storage_delete_own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'book-music-books'
         and (storage.foldername(name))[1] = (select auth.uid())::text);
