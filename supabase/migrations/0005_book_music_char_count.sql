-- Normalized text length, used to scale step-duration estimates (ETA).
alter table public.book_music_books add column if not exists char_count int;
