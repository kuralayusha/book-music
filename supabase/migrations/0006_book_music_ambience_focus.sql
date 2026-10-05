-- Ambience focus: one theme per book + location beds + weather; the mood palette is gone.

alter table public.book_music_books drop column music_palette;

delete from public.book_music_audio_tracks where kind = 'cue';
alter table public.book_music_audio_tracks drop constraint book_music_audio_tracks_cue_check;
alter table public.book_music_audio_tracks drop column cue;
alter table public.book_music_audio_tracks drop constraint book_music_audio_tracks_kind_check;
alter table public.book_music_audio_tracks
  add constraint book_music_audio_tracks_kind_check check (kind in ('theme', 'ambience'));

alter table public.book_music_locations
  add column scene_count integer not null default 0,
  add column paragraph_share real not null default 0,
  add column sound_prompt text;

-- Prompt-cache hit ratio per step and model (LLM calls only).
create view public.book_music_cache_by_step_model with (security_invoker = true) as
select
  user_id,
  step,
  model,
  count(*) as calls,
  coalesce(sum(input_tokens), 0) as input_tokens,
  coalesce(sum(cached_tokens), 0) as cached_tokens
from public.book_music_ai_calls
where status = 'success' and operation = 'generateText'
group by user_id, step, model;
