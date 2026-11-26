-- ConXion production release (Nov 2026). Run ONCE on conxion-production, with nothing selected.
-- Bundles, in order:
--   1. 2026-11-21_events_curated_organizer.sql     (imported events show the real organizer)
--   2. 2026-11-21_remove_placeholder_avatars.sql   (no stranger stock photo as default avatar)
--   3. 2026-11-23_allow_server_chat_messages.sql   (founder welcome message can be sent)
--   4. 2026-11-27_early_access_unlimited_chats.sql (no chat activation limits during early access)
--   5. Founder account: admin + unlimited chats
-- Every part is safe to re-run. The last result shows a summary.

-- ═══ 1 ═══
-- Curated (admin-imported) events: show the real organizer instead of the admin who imported them.
-- Safe to re-run.

alter table public.events add column if not exists curated boolean not null default false;
alter table public.events add column if not exists organizer_name text;

-- Backfill events already imported with the bulk import tool (identified by its footer).
update public.events
set curated = true
where curated = false
  and description like '%Listed by ConXion from public info%';

-- The importing admin was auto-added as "host" attendee by create_event; drop that row
-- so curated events don't show "1 people responded" or appear in the admin's attendance.
delete from public.event_members em
using public.events e
where em.event_id = e.id
  and e.curated = true
  and em.user_id = e.host_user_id
  and em.status = 'host';

notify pgrst, 'reload schema';


-- ═══ 2 ═══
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


-- ═══ 3 ═══
-- Let the server (service role) and admins post normal chat messages, e.g. the founder's welcome message
-- to new members. Members' own messages still need an accepted request (unchanged rule).
-- Once a text message exists in a thread, the existing rule lets the recipient reply.
-- Safe to re-run.

create or replace function public.cx_enforce_thread_text_unlock()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
begin
  if coalesce(new.message_type, 'text') <> 'text' then
    return new;
  end if;

  -- Trusted senders: the server (service role key) and admins (e.g. the founder's welcome message).
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role'
     or coalesce(current_setting('role', true), '') = 'service_role'
     or exists (select 1 from public.admins a where a.user_id = new.sender_id) then
    return new;
  end if;

  if not public.cx_thread_chat_unlocked(new.thread_id, auth.uid()) then
    raise exception 'chat_locked_until_accepted_request';
  end if;

  return new;
end;
$function$;

revoke execute on function public.cx_enforce_thread_text_unlock() from anon, authenticated;

-- The daily message limit requires a signed-in sender. Server messages (service role key) have no
-- signed-in user, so they skip it. Members' messages are counted exactly as before.
create or replace function public.bump_thread_message_daily_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_count int := 0;
begin
  if coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role'
     or coalesce(current_setting('role', true), '') = 'service_role' then
    return new;
  end if;

  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;

  if new.sender_id is distinct from auth.uid() then
    raise exception 'sender_mismatch';
  end if;

  insert into public.message_limits(user_id, date_key, sent_count)
  values (new.sender_id, current_date, 1)
  on conflict (user_id, date_key)
  do update set sent_count = public.message_limits.sent_count + 1
  returning sent_count into v_count;

  if v_count > 100 then
    raise exception 'daily_limit_reached';
  end if;

  return new;
end;
$function$;

revoke execute on function public.bump_thread_message_daily_limit() from anon, authenticated;

-- ═══ 4 ═══
-- Early access: unlimited chat activations and active chats for everyone.
-- During the free beta the monthly activation counter only added friction ("reactivate chat",
-- "0/30 resets Dec 1") and protected nothing. Anti-spam rules stay as they are:
--   - free text only after a request is accepted (cx_enforce_thread_text_unlock)
--   - 100 messages per person per day (bump_thread_message_daily_limit)
-- When early access ends, is_early_access() returns false and the free limit goes back to 10.
-- Safe to re-run.

create or replace function public.cx_ensure_user_messaging_cycle(
  p_user_id uuid,
  p_at timestamp with time zone default now()
)
returns public.user_messaging_cycles
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_cycle_start date;
  v_cycle_end date;
  v_plan text := 'free';
  v_free_limit integer := case when public.is_early_access() then 1000000 else 10 end;
  v_monthly_limit integer := null;
  v_concurrent_limit integer := null;
  v_row public.user_messaging_cycles%rowtype;
begin
  if p_user_id is null then
    raise exception 'user_required';
  end if;

  select cycle_start, cycle_end
    into v_cycle_start, v_cycle_end
  from public.cx_messaging_cycle_bounds(p_at);

  select
    coalesce(plan, 'free'),
    case
      when coalesce(plan, 'free') = 'premium' then coalesce(monthly_activation_limit, 1000000)
      else coalesce(monthly_activation_limit, v_free_limit)
    end,
    case
      when coalesce(plan, 'free') = 'premium' then coalesce(concurrent_active_limit, 1000000)
      else coalesce(concurrent_active_limit, v_free_limit)
    end
  into v_plan, v_monthly_limit, v_concurrent_limit
  from public.user_messaging_plans
  where user_id = p_user_id
  limit 1;

  v_plan := coalesce(v_plan, 'free');
  v_monthly_limit := coalesce(v_monthly_limit, case when v_plan = 'premium' then 1000000 else v_free_limit end);
  v_concurrent_limit := coalesce(v_concurrent_limit, case when v_plan = 'premium' then 1000000 else v_free_limit end);

  insert into public.user_messaging_cycles (
    user_id,
    cycle_start,
    cycle_end,
    plan,
    monthly_activation_limit,
    concurrent_active_limit
  )
  values (
    p_user_id,
    v_cycle_start,
    v_cycle_end,
    v_plan,
    v_monthly_limit,
    v_concurrent_limit
  )
  on conflict (user_id, cycle_start)
  do update set
    cycle_end = excluded.cycle_end,
    plan = excluded.plan,
    monthly_activation_limit = excluded.monthly_activation_limit,
    concurrent_active_limit = excluded.concurrent_active_limit,
    updated_at = now()
  returning * into v_row;

  return v_row;
end;
$function$;


-- Apply the new limit to the current cycle right away (instead of waiting for each member's next send).
update public.user_messaging_cycles c
   set monthly_activation_limit = 1000000,
       concurrent_active_limit = 1000000,
       updated_at = now()
 where public.is_early_access()
   and c.cycle_end >= current_date
   and coalesce(c.plan, 'free') = 'free';

-- ═══ 5 ═══ Founder account (josh.bucio@gmail.com): admin tools + unlimited chats.
insert into public.admins (user_id)
select u.id from auth.users u
where u.email = 'josh.bucio@gmail.com'
  and not exists (select 1 from public.admins a where a.user_id = u.id);

insert into public.user_messaging_plans (user_id, plan)
select id, 'premium' from auth.users where email = 'josh.bucio@gmail.com'
on conflict (user_id) do update set plan = 'premium', updated_at = now();

-- ═══ Summary ═══ founder_id goes into Vercel as WELCOME_SENDER_USER_ID (Production).
select
  (select id from auth.users where email = 'josh.bucio@gmail.com') as founder_id,
  exists (select 1 from public.admins a join auth.users u on u.id = a.user_id where u.email = 'josh.bucio@gmail.com') as founder_is_admin,
  (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'events' and column_name = 'curated') as curated_column,
  (select count(*) from public.profiles where avatar_url ilike '%pravatar.cc%') as placeholder_avatars_left,
  (select max(monthly_activation_limit) from public.user_messaging_cycles where cycle_end >= current_date) as chat_limit_now;
