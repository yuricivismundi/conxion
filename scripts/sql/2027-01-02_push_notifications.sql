-- Push notifications for the iPhone app (Jan 2, 2027).
--
-- 1. push_devices: one row per phone (APNs token) and member. Only the server (service role) reads or
--    writes it, through /api/push/devices.
-- 2. push_dispatch_settings: where the database sends "a new message / notification was saved"
--    (the /api/push/dispatch URL and its secret). Empty = pushes are off.
-- 3. Triggers on thread_messages and notifications call that URL with pg_net, only when someone in
--    the chat (or the notified member) has the app. The call never blocks or breaks the insert.
--
-- After running this, turn pushes on (once per project, with your own secret, the same value as
-- PUSH_DISPATCH_SECRET in Vercel):
--   insert into public.push_dispatch_settings (id, dispatch_url, secret)
--   values (true, 'https://staging.conxion.social/api/push/dispatch', '<secret>')
--   on conflict (id) do update set dispatch_url = excluded.dispatch_url, secret = excluded.secret;
-- Production uses https://conxion.social/api/push/dispatch.

create extension if not exists pg_net with schema extensions;

create table if not exists public.push_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  token text not null unique,
  platform text not null default 'ios' check (platform in ('ios', 'android')),
  apns_env text check (apns_env in ('production', 'sandbox')),
  app_version text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_sent_at timestamptz
);

create index if not exists push_devices_user_id_idx on public.push_devices (user_id);

alter table public.push_devices enable row level security;
alter table public.push_devices force row level security;
revoke all on public.push_devices from anon, authenticated;

create table if not exists public.push_dispatch_settings (
  id boolean primary key default true check (id),
  dispatch_url text not null,
  secret text not null,
  updated_at timestamptz not null default now()
);

alter table public.push_dispatch_settings enable row level security;
alter table public.push_dispatch_settings force row level security;
revoke all on public.push_dispatch_settings from anon, authenticated;

-- Sends { kind, id } to the dispatch URL. Returns quietly when pushes are off or anything fails.
create or replace function public.cx_push_dispatch(p_kind text, p_id uuid)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_url text;
  v_secret text;
begin
  select dispatch_url, secret into v_url, v_secret from public.push_dispatch_settings where id;
  if v_url is null or v_secret is null then
    return;
  end if;
  perform net.http_post(
    url := v_url,
    body := jsonb_build_object('kind', p_kind, 'id', p_id),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', v_secret),
    timeout_milliseconds := 8000
  );
exception when others then
  -- A push must never stop a message or notification from being saved.
  raise warning 'cx_push_dispatch skipped: %', sqlerrm;
end;
$$;

revoke execute on function public.cx_push_dispatch(text, uuid) from public, anon, authenticated;

-- New chat message: only one-to-one chats, only plain text, only when another participant has the app.
create or replace function public.cx_push_on_thread_message()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_type text;
begin
  if coalesce(to_jsonb(new) ->> 'message_type', 'text') <> 'text' then
    return new;
  end if;

  select t.thread_type into v_type from public.threads t where t.id = new.thread_id;
  if v_type is null or v_type not in ('connection', 'direct', 'trip') then
    return new;
  end if;

  if exists (
    select 1
    from public.thread_participants tp
    join public.push_devices pd on pd.user_id = tp.user_id
    where tp.thread_id = new.thread_id
      and tp.user_id <> new.sender_id
  ) then
    perform public.cx_push_dispatch('message', new.id);
  end if;
  return new;
exception when others then
  raise warning 'cx_push_on_thread_message skipped: %', sqlerrm;
  return new;
end;
$$;

drop trigger if exists trg_cx_push_on_thread_message on public.thread_messages;
create trigger trg_cx_push_on_thread_message
after insert on public.thread_messages
for each row execute function public.cx_push_on_thread_message();

-- New bell notification: only when the member has the app.
create or replace function public.cx_push_on_notification()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(new.is_read, false) then
    return new;
  end if;
  if exists (select 1 from public.push_devices pd where pd.user_id = new.user_id) then
    perform public.cx_push_dispatch('notification', new.id);
  end if;
  return new;
exception when others then
  raise warning 'cx_push_on_notification skipped: %', sqlerrm;
  return new;
end;
$$;

drop trigger if exists trg_cx_push_on_notification on public.notifications;
create trigger trg_cx_push_on_notification
after insert on public.notifications
for each row execute function public.cx_push_on_notification();

revoke execute on function public.cx_push_on_thread_message() from public, anon, authenticated;
revoke execute on function public.cx_push_on_notification() from public, anon, authenticated;

-- Check: both triggers exist and the tables are locked to the server.
select
  (select count(*) from pg_trigger where tgname in ('trg_cx_push_on_thread_message', 'trg_cx_push_on_notification')) as push_triggers,
  (select relrowsecurity from pg_class where oid = 'public.push_devices'::regclass) as devices_rls,
  (select count(*) from public.push_dispatch_settings) as dispatch_configured;
