-- Major locations compose 1–3 shared catalog beds instead of a custom SFX prompt.
alter table public.book_music_locations
  add column if not exists sound_layers jsonb;

comment on column public.book_music_locations.sound_layers is
  'JSON array of catalog AmbienceBed keys (1–3) that play together for this place';
comment on column public.book_music_locations.sound_prompt is
  'Legacy English SFX prompt; unused by the catalog-layer pipeline';
