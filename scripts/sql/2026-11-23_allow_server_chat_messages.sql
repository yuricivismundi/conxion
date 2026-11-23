-- Let the server (service role) post normal chat messages, e.g. the founder's welcome message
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

  -- Server-side inserts (service role key) are trusted.
  if coalesce(auth.role(), '') = 'service_role'
     or coalesce(current_setting('request.jwt.claim.role', true), '') = 'service_role'
     or coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role' then
    return new;
  end if;

  if not public.cx_thread_chat_unlocked(new.thread_id, auth.uid()) then
    raise exception 'chat_locked_until_accepted_request';
  end if;

  return new;
end;
$function$;

revoke execute on function public.cx_enforce_thread_text_unlock() from anon, authenticated;
