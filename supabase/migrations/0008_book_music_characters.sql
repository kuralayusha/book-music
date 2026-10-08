-- Character chat: works, characters, knowledge chunks, messages.
-- Opt-in indexing (not part of the text pipeline).

alter table public.book_music_pipeline_runs drop constraint book_music_pipeline_runs_kind_check;
alter table public.book_music_pipeline_runs
  add constraint book_music_pipeline_runs_kind_check
  check (kind in ('text', 'audio', 'characters'));

create table public.book_music_works (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  canonical_title text not null,
  author text,
  fingerprint jsonb not null default '{}',
  embedding extensions.vector(768),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index book_music_works_user_idx on public.book_music_works (user_id, canonical_title);

create table public.book_music_work_books (
  work_id uuid not null references public.book_music_works on delete cascade,
  book_id uuid not null references public.book_music_books on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  primary key (work_id, book_id),
  unique (book_id)
);
create index book_music_work_books_user_idx on public.book_music_work_books (user_id);

create table public.book_music_characters (
  id uuid primary key default gen_random_uuid(),
  work_id uuid not null references public.book_music_works on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  canonical_name text not null,
  slug text not null,
  aliases text[] not null default '{}',
  tier text not null check (tier in ('protagonist', 'major', 'supporting', 'minor')),
  importance real not null default 0,
  voice text,
  embedding extensions.vector(768),
  created_at timestamptz not null default now(),
  unique (work_id, slug)
);
create index book_music_characters_user_idx on public.book_music_characters (user_id, work_id, importance desc);

create table public.book_music_character_books (
  character_id uuid not null references public.book_music_characters on delete cascade,
  book_id uuid not null references public.book_music_books on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  local_name text not null,
  role text,
  scene_count int not null default 0,
  primary key (character_id, book_id)
);
create index book_music_character_books_book_idx on public.book_music_character_books (book_id);

create table public.book_music_character_chunks (
  id uuid primary key default gen_random_uuid(),
  character_id uuid not null references public.book_music_characters on delete cascade,
  book_id uuid not null references public.book_music_books on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  scene_idx int not null,
  summary text not null,
  quote text,
  embedding extensions.vector(768),
  created_at timestamptz not null default now()
);
create index book_music_character_chunks_char_idx on public.book_music_character_chunks (character_id, book_id);

create table public.book_music_character_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  character_id uuid not null references public.book_music_characters on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  created_at timestamptz not null default now()
);
create index book_music_character_messages_thread_idx
  on public.book_music_character_messages (user_id, character_id, created_at);

create or replace function public.book_music_prune_empty_works()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  delete from public.book_music_works w
  where w.id = old.work_id
    and not exists (select 1 from public.book_music_work_books b where b.work_id = w.id);
  return null;
end;
$$;

create trigger book_music_work_books_prune
  after delete on public.book_music_work_books
  for each row execute procedure public.book_music_prune_empty_works();

create or replace function public.book_music_prune_empty_characters()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  delete from public.book_music_characters c
  where c.id = old.character_id
    and not exists (select 1 from public.book_music_character_books b where b.character_id = c.id);
  return null;
end;
$$;

create trigger book_music_character_books_prune
  after delete on public.book_music_character_books
  for each row execute procedure public.book_music_prune_empty_characters();

alter table public.book_music_works enable row level security;
alter table public.book_music_work_books enable row level security;
alter table public.book_music_characters enable row level security;
alter table public.book_music_character_books enable row level security;
alter table public.book_music_character_chunks enable row level security;
alter table public.book_music_character_messages enable row level security;

create policy "book_music_works_select_own" on public.book_music_works
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "book_music_work_books_select_own" on public.book_music_work_books
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "book_music_characters_select_own" on public.book_music_characters
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "book_music_character_books_select_own" on public.book_music_character_books
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "book_music_character_chunks_select_own" on public.book_music_character_chunks
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "book_music_character_messages_select_own" on public.book_music_character_messages
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "book_music_character_messages_insert_own" on public.book_music_character_messages
  for insert to authenticated with check ((select auth.uid()) = user_id);
