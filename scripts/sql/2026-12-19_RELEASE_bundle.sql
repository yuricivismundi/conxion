-- ConXion release bundle (Dec 18–19). Run on STAGING first, then PRODUCTION. Safe to re-run.

-- ===================== 2026-12-18_teacher_weekly_hours.sql =====================
-- Teacher weekly hours: set "Tue + Thu 18:00–20:00" once, open slots stay listed 8 weeks ahead forever.
-- The daily cron calls cx_extend_teacher_weekly_hours(); saving the hours calls cx_apply_teacher_weekly_hours().
-- Removing one date (day off) keeps it removed. Slots with a pending or accepted booking are never touched.
-- Safe to re-run.

create table if not exists public.teacher_weekly_hours (
  teacher_id uuid not null references auth.users(id) on delete cascade,
  weekday smallint not null check (weekday between 0 and 6), -- 0 = Sunday … 6 = Saturday (JS getDay)
  start_time time not null,
  end_time time not null,
  updated_at timestamptz not null default now(),
  primary key (teacher_id, weekday),
  constraint teacher_weekly_hours_time_chk check (start_time < end_time)
);

alter table public.teacher_weekly_hours enable row level security;

drop policy if exists teacher_weekly_hours_owner_all on public.teacher_weekly_hours;
create policy teacher_weekly_hours_owner_all on public.teacher_weekly_hours
  for all using (auth.uid() = teacher_id) with check (auth.uid() = teacher_id);

grant select, insert, update, delete on public.teacher_weekly_hours to authenticated;

-- Where a slot came from: 'manual' (one-off) or 'weekly' (generated from weekly hours).
alter table public.teacher_session_availability add column if not exists source text not null default 'manual';

-- Generate (and optionally prune) one teacher's weekly slots.
create or replace function public.cx_apply_teacher_weekly_hours(
  p_teacher_id uuid default null,
  p_weeks_ahead integer default 8,
  p_prune boolean default true
)
returns integer
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_teacher uuid := coalesce(p_teacher_id, auth.uid());
  v_weeks integer := least(greatest(coalesce(p_weeks_ahead, 8), 1), 12);
  v_inserted integer := 0;
begin
  if v_teacher is null then
    raise exception 'not_authenticated';
  end if;
  if auth.uid() is not null and auth.uid() <> v_teacher and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'not_allowed';
  end if;

  if p_prune then
    -- Future weekly slots that no longer match the hours and have no live booking go away.
    delete from public.teacher_session_availability a
    where a.teacher_id = v_teacher
      and a.source = 'weekly'
      and a.availability_date >= current_date
      and a.is_available = true
      and not exists (
        select 1 from public.teacher_weekly_hours h
        where h.teacher_id = v_teacher
          and h.weekday = extract(dow from a.availability_date)::smallint
          and h.start_time = a.start_time
          and h.end_time = a.end_time
      )
      and not exists (
        select 1 from public.teacher_session_bookings b
        where b.availability_id = a.id and b.status in ('pending', 'accepted')
      );
  end if;

  insert into public.teacher_session_availability (teacher_id, availability_date, start_time, end_time, is_available, note, source)
  select v_teacher, d::date, h.start_time, h.end_time, true, null, 'weekly'
  from generate_series(current_date + 1, current_date + v_weeks * 7, interval '1 day') as d
  join public.teacher_weekly_hours h
    on h.teacher_id = v_teacher and h.weekday = extract(dow from d)::smallint
  on conflict (teacher_id, availability_date, start_time, end_time) do nothing;
  get diagnostics v_inserted = row_count;

  return v_inserted;
end;
$function$;

revoke all on function public.cx_apply_teacher_weekly_hours(uuid, integer, boolean) from public, anon;
grant execute on function public.cx_apply_teacher_weekly_hours(uuid, integer, boolean) to authenticated, service_role;

-- Daily cron: keep every teacher's weekly hours listed 8 weeks ahead (adds only, never deletes).
create or replace function public.cx_extend_teacher_weekly_hours(p_weeks_ahead integer default 8)
returns integer
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_teacher uuid;
  v_total integer := 0;
begin
  for v_teacher in select distinct teacher_id from public.teacher_weekly_hours loop
    v_total := v_total + public.cx_apply_teacher_weekly_hours(v_teacher, p_weeks_ahead, false);
  end loop;
  return v_total;
end;
$function$;

revoke all on function public.cx_extend_teacher_weekly_hours(integer) from public, anon, authenticated;
grant execute on function public.cx_extend_teacher_weekly_hours(integer) to service_role;

-- Backfill: teachers who already have the same weekday + hours open 3+ times ahead get those as weekly hours,
-- so their slots keep extending (Dance Page setup created 8 weeks of these).
insert into public.teacher_weekly_hours (teacher_id, weekday, start_time, end_time)
select teacher_id, dow, start_time, end_time
from (
  select teacher_id,
         extract(dow from availability_date)::smallint as dow,
         start_time, end_time,
         count(*) as n,
         row_number() over (
           partition by teacher_id, extract(dow from availability_date)
           order by count(*) desc, start_time
         ) as rk
  from public.teacher_session_availability
  where availability_date >= current_date
  group by teacher_id, extract(dow from availability_date), start_time, end_time
) s
where n >= 3 and rk = 1
on conflict (teacher_id, weekday) do nothing;

update public.teacher_session_availability a
set source = 'weekly'
from public.teacher_weekly_hours h
where a.teacher_id = h.teacher_id
  and h.weekday = extract(dow from a.availability_date)::smallint
  and a.start_time = h.start_time
  and a.end_time = h.end_time
  and a.availability_date >= current_date
  and a.source = 'manual';

select public.cx_extend_teacher_weekly_hours(8) as slots_added;

-- ===================== 2026-12-18_ai_usage_and_event_repeat.sql =====================
-- AI usage log: every flyer read is counted, so the app can cap reads per member and per day.
-- Only the server (service key) reads or writes it. Safe to re-run.
create table if not exists public.ai_usage (
  id bigserial primary key,
  user_id uuid references auth.users(id) on delete set null,
  feature text not null,
  ok boolean not null default true,
  input_tokens integer,
  output_tokens integer,
  created_at timestamptz not null default now()
);
create index if not exists ai_usage_feature_day_idx on public.ai_usage (feature, created_at desc);
create index if not exists ai_usage_user_day_idx on public.ai_usage (user_id, feature, created_at desc);
alter table public.ai_usage enable row level security;
revoke all on public.ai_usage from anon, authenticated;

-- Daily cost check (rough, Haiku-class pricing): select * from public.ai_usage_daily;
create or replace view public.ai_usage_daily as
select date_trunc('day', created_at)::date as day,
       feature,
       count(*) as reads,
       count(distinct user_id) as members,
       sum(coalesce(input_tokens, 0)) as input_tokens,
       sum(coalesce(output_tokens, 0)) as output_tokens
from public.ai_usage
group by 1, 2
order by 1 desc;
revoke all on public.ai_usage_daily from anon, authenticated;

-- ===================== 2026-12-18_hosting_photo.sql =====================
-- Hosting listing: one photo of the place the host offers (couch, room…). Shown on host cards in Discover.
-- Safe to re-run.
alter table public.profiles add column if not exists hosting_photo_url text;

-- ===================== 2026-12-19_guards.sql =====================
-- Guards: (1) a log of non-essential emails so booking emails never eat the daily quota that
-- login codes need; (2) hosting photos are reviewed by an admin before anyone sees them.
-- Needs 2026-12-18_hosting_photo.sql first. Safe to re-run.

-- 1. Email send log (server-only)
create table if not exists public.email_send_log (
  id bigserial primary key,
  kind text not null,
  recipient_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists email_send_log_day_idx on public.email_send_log (created_at desc);
create index if not exists email_send_log_recipient_idx on public.email_send_log (recipient_id, created_at desc);
alter table public.email_send_log enable row level security;
revoke all on public.email_send_log from anon, authenticated;

-- 2. Hosting photo review: any new/changed photo goes back to 'pending'; members can't approve themselves.
alter table public.profiles add column if not exists hosting_photo_status text;

create or replace function public.cx_guard_hosting_photo_status()
returns trigger
language plpgsql
as $function$
begin
  if new.hosting_photo_url is distinct from old.hosting_photo_url then
    new.hosting_photo_status := case when new.hosting_photo_url is null then null else 'pending' end;
  elsif new.hosting_photo_status is distinct from old.hosting_photo_status
        and coalesce(auth.role(), '') <> 'service_role' then
    new.hosting_photo_status := old.hosting_photo_status;
  end if;
  return new;
end;
$function$;

drop trigger if exists trg_guard_hosting_photo_status on public.profiles;
create trigger trg_guard_hosting_photo_status
  before update on public.profiles
  for each row execute function public.cx_guard_hosting_photo_status();

-- Photos already uploaded wait for review.
update public.profiles set hosting_photo_status = 'pending'
where hosting_photo_url is not null and hosting_photo_status is null;
