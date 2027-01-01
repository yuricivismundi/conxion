-- Trip description ("note"). The Create/Edit trip form had a Description box, but nothing stored it,
-- so what people typed was lost. Up to 600 characters, like the form. Safe to run more than once.
alter table public.trips add column if not exists note text;
alter table public.trips drop constraint if exists trips_note_length;
alter table public.trips add constraint trips_note_length check (note is null or char_length(note) <= 600);
