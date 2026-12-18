-- Hosting listing: one photo of the place the host offers (couch, room…). Shown on host cards in Discover.
-- Safe to re-run.
alter table public.profiles add column if not exists hosting_photo_url text;
