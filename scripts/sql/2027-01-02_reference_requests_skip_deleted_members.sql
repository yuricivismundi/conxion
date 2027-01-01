-- References: "Could not sync reference data" (Jan 2, 2027).
--
-- cx_sync_reference_requests() creates a reference prompt for every past trip, hosting, event...
-- One old trip request points to a member whose account no longer exists, so the insert broke the
-- foreign key (reference_requests_peer_user_id_fkey) and the whole sync failed: the References tab
-- showed an error and no references.
--
-- Fix: reference prompts about (or for) an account that no longer exists are skipped quietly.
-- Works whatever version of the sync function is installed.

create or replace function public.cx_reference_requests_skip_missing_members()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.user_id is null
     or new.peer_user_id is null
     or not exists (select 1 from auth.users u where u.id = new.user_id)
     or not exists (select 1 from auth.users u where u.id = new.peer_user_id) then
    return null; -- a deleted member: no reference prompt
  end if;
  return new;
end;
$$;

revoke execute on function public.cx_reference_requests_skip_missing_members() from public, anon, authenticated;

drop trigger if exists trg_cx_reference_requests_skip_missing_members on public.reference_requests;
create trigger trg_cx_reference_requests_skip_missing_members
before insert on public.reference_requests
for each row execute function public.cx_reference_requests_skip_missing_members();

-- Check (run on its own afterwards; should finish without an error):
--   begin;
--   set local role authenticated;
--   select set_config('request.jwt.claims', '{"sub":"5fd75dd8-1893-4eb4-a8cc-6f026fd10d02","role":"authenticated"}', true);
--   select public.cx_sync_reference_requests();
--   rollback;
select count(*) as skip_trigger_installed
from pg_trigger
where tgname = 'trg_cx_reference_requests_skip_missing_members';
