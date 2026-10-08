create policy "book_music_character_messages_delete_own" on public.book_music_character_messages
  for delete to authenticated using ((select auth.uid()) = user_id);
