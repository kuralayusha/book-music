-- Keep users' data isolated from each other.

-- The pipeline downloads `source_path` with the secret key, which bypasses
-- storage policies, so a row may only point inside its owner's own folder.
alter table public.book_music_books
  add constraint book_music_books_source_path_check
  check (source_path = user_id::text || '/' || id::text || '/source.' || source_type);

-- Shared ambience rows carry the id of the user and book that generated them.
-- Only the server needs to read them across users.
drop policy "book_music_audio_tracks_select" on public.book_music_audio_tracks;
create policy "book_music_audio_tracks_select_own" on public.book_music_audio_tracks
  for select to authenticated using ((select auth.uid()) = user_id);
