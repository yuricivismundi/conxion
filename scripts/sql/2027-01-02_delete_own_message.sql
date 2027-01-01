-- Chat: "Delete" on your own message did nothing (Jan 2, 2027).
--
-- The delete rule on thread_messages also requires a thread_participants row for you. Some direct
-- chats (created from requests and bookings) don't have one for both people, so the delete matched
-- nothing, showed no error, and the message came back on reload.
--
-- cx_delete_own_message(id) deletes a message only if you sent it, whether or not the participant row
-- exists. Returns true when something was deleted.

create or replace function public.cx_delete_own_message(p_message_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_deleted integer := 0;
begin
  if v_me is null then
    raise exception 'not_authenticated';
  end if;
  delete from public.thread_messages
  where id = p_message_id
    and sender_id = v_me;
  get diagnostics v_deleted = row_count;
  return v_deleted > 0;
end;
$$;

revoke execute on function public.cx_delete_own_message(uuid) from public, anon;
grant execute on function public.cx_delete_own_message(uuid) to authenticated;

select to_regprocedure('public.cx_delete_own_message(uuid)') is not null as delete_own_message_installed;
