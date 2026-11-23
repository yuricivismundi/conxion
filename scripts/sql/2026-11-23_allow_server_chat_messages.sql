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
