alter table public.book_music_books drop constraint book_music_books_source_type_check;
alter table public.book_music_books
  add constraint book_music_books_source_type_check check (source_type in ('txt', 'rtf', 'pdf', 'docx'));

update storage.buckets
set allowed_mime_types = array['text/plain', 'application/rtf', 'text/rtf', 'application/pdf',
                               'application/vnd.openxmlformats-officedocument.wordprocessingml.document']
where id = 'book-music-books';
