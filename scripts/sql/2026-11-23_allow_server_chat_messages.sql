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
