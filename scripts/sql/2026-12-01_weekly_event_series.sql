-- Weekly (and every-two-weeks) events that keep themselves fresh.
-- A series always has its next 8 weeks of dates listed: the daily cron calls
-- cx_extend_weekly_series(), which copies the latest occurrence 1 or 2 weeks later (local time,
-- so daylight-saving changes don't shift the hour). Stop a series by setting auto_extend = false
-- (or ends_on). Cancelling or hiding a single date doesn't stop the series.
-- Also groups the weekly socials already imported (4 copies each) into series.
-- Needs 2026-11-21_events_curated_organizer.sql first. Safe to re-run.

-- 1. Weekly series that extend themselves
alter table public.event_series drop constraint if exists event_series_recurrence_kind_chk;
alter table public.event_series
  add constraint event_series_recurrence_kind_chk
  check (recurrence_kind in ('weekly', 'biweekly', 'monthly', 'custom'));
alter table public.event_series add column if not exists auto_extend boolean not null default false;
alter table public.event_series add column if not exists ends_on date;

-- 2. The extender (run daily by the cron with the service key)
create or replace function public.cx_extend_weekly_series(p_weeks_ahead integer default 8)
returns integer
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_series public.event_series%rowtype;
  v_last public.events%rowtype;
  v_tpl public.events%rowtype;
  v_tz text;
  v_new_start timestamptz;
  v_new_end timestamptz;
  v_created integer := 0;
  v_guard integer;
  v_step interval;
  v_horizon timestamptz := now() + make_interval(days => 7 * greatest(1, least(coalesce(p_weeks_ahead, 8), 16)));
begin
  for v_series in
    select * from public.event_series where auto_extend and recurrence_kind in ('weekly', 'biweekly')
  loop
    v_tz := coalesce(nullif(trim(v_series.timezone), ''), 'Europe/Tallinn');
    v_step := case when v_series.recurrence_kind = 'biweekly' then interval '14 days' else interval '7 days' end;
    v_guard := 0;
    loop
      v_guard := v_guard + 1;
      exit when v_guard > 20;

      -- Dates continue from the latest occurrence; content comes from the latest one still on.
      select * into v_last from public.events
       where event_series_id = v_series.id
       order by starts_at desc limit 1;
      exit when not found;

      select * into v_tpl from public.events
       where event_series_id = v_series.id
         and status = 'published'
         and not coalesce(hidden_by_admin, false)
       order by starts_at desc limit 1;
      exit when not found;

      v_new_start := ((v_last.starts_at at time zone v_tz) + v_step) at time zone v_tz;
      v_new_end := ((v_last.ends_at at time zone v_tz) + v_step) at time zone v_tz;
      exit when v_new_start > v_horizon;
      exit when v_series.ends_on is not null and (v_new_start at time zone v_tz)::date > v_series.ends_on;

      insert into public.events (
        host_user_id, title, description, event_type, visibility, city, country,
        venue_name, venue_address, starts_at, ends_at, capacity, cover_url, links, status,
        cover_status, cover_reviewed_by, cover_reviewed_at, styles, event_access_type, chat_mode,
        max_members, show_guest_list, guests_can_invite, approve_messages,
        event_series_id, series_position, curated, organizer_name
      )
      values (
        v_tpl.host_user_id, v_tpl.title, v_tpl.description, v_tpl.event_type, v_tpl.visibility, v_tpl.city, v_tpl.country,
        v_tpl.venue_name, v_tpl.venue_address, v_new_start, v_new_end, v_tpl.capacity, v_tpl.cover_url, v_tpl.links, 'published',
        v_tpl.cover_status, v_tpl.cover_reviewed_by, v_tpl.cover_reviewed_at, v_tpl.styles, v_tpl.event_access_type, v_tpl.chat_mode,
        v_tpl.max_members, v_tpl.show_guest_list, v_tpl.guests_can_invite, v_tpl.approve_messages,
        v_series.id, coalesce(v_last.series_position, 0) + 1, coalesce(v_tpl.curated, false), v_tpl.organizer_name
      );
      v_created := v_created + 1;
    end loop;
  end loop;
  return v_created;
end;
$function$;

revoke execute on function public.cx_extend_weekly_series(integer) from public, anon, authenticated;
grant execute on function public.cx_extend_weekly_series(integer) to service_role;

-- 3. Group the socials already imported (same title, venue, weekday and time) into series.
--    Dates 7 days apart become weekly, 14 days apart every two weeks; anything else is left alone.
do $$
declare
  g record;
  v_series uuid;
  v_gap integer;
begin
  for g in
    select
      e.title,
      coalesce(e.venue_name, '') as venue,
      e.city,
      extract(isodow from e.starts_at at time zone 'Europe/Tallinn') as dow,
      to_char(e.starts_at at time zone 'Europe/Tallinn', 'HH24:MI') as hm,
      (array_agg(e.host_user_id order by e.starts_at))[1] as host,
      array_agg(e.id order by e.starts_at) as ids
    from public.events e
    where coalesce(e.curated, false)
      and e.event_series_id is null
      and e.status = 'published'
      and e.event_type = 'Social'
    group by 1, 2, 3, 4, 5
    having count(*) >= 2
  loop
    select min(d) into v_gap
      from (
        select (e.starts_at at time zone 'Europe/Tallinn')::date
             - lag((e.starts_at at time zone 'Europe/Tallinn')::date) over (order by e.starts_at) as d
          from public.events e
         where e.id = any(g.ids)
      ) gaps
     where d is not null;
    continue when v_gap is null or v_gap not in (7, 14);

    insert into public.event_series (host_user_id, recurrence_kind, timezone, auto_extend, metadata)
    values (g.host, case when v_gap = 14 then 'biweekly' else 'weekly' end, 'Europe/Tallinn', true,
            jsonb_build_object('title', g.title, 'source', 'import'))
    returning id into v_series;

    update public.events e
       set event_series_id = v_series,
           series_position = x.pos
      from unnest(g.ids) with ordinality as x(id, pos)
     where e.id = x.id;
  end loop;
end $$;

-- 4. Fill the next 8 weeks now, and show the result
select
  public.cx_extend_weekly_series(8) as events_added,
  (select count(*) from public.event_series where auto_extend and recurrence_kind in ('weekly', 'biweekly')) as repeating_series,
  (select max(starts_at)::date from public.events e
     join public.event_series s on s.id = e.event_series_id
    where s.auto_extend) as listed_until;
