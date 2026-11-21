-- profiles.avatar_url defaulted to 'https://i.pravatar.cc/300' (a random stock photo of a stranger),
-- so members without a photo were shown with someone else's face and counted as "has photo".
-- Remove the default and clear the placeholder. Safe to re-run.

-- Two check constraints required a non-blank avatar_url (which is why the placeholder default existed).
-- Photos are optional at signup now, so the constraints go too.
alter table public.profiles drop constraint if exists profiles_avatar_not_blank;
alter table public.profiles drop constraint if exists profiles_avatar_required;
alter table public.profiles alter column avatar_url drop default;

update public.profiles
set avatar_url = null
where avatar_url ilike 'https://i.pravatar.cc%'
  and avatar_path is null;

-- check (both should be 0 / null)
select
  (select count(*) from public.profiles where avatar_url ilike '%pravatar.cc%') as placeholder_left,
  (select column_default from information_schema.columns
    where table_schema = 'public' and table_name = 'profiles' and column_name = 'avatar_url') as avatar_url_default;
