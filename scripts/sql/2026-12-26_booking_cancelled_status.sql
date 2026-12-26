-- Private class bookings could never be cancelled: the table only allowed
-- pending / accepted / declined, so "Cancel request" and "Cancel session" failed with a 500.
-- Run on staging, then on production with the release. Safe to run more than once.

alter table public.teacher_session_bookings
  drop constraint if exists teacher_session_bookings_status_chk;

alter table public.teacher_session_bookings
  add constraint teacher_session_bookings_status_chk
  check (status in ('pending', 'accepted', 'declined', 'cancelled'));

-- Check: should list the 4 statuses
select pg_get_constraintdef(oid) as status_rule
from pg_constraint
where conname = 'teacher_session_bookings_status_chk';
