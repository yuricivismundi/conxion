-- One-time fix: give back future private-class slots that stayed locked after a request
-- was declined by the teacher or withdrawn by the student while still pending.
-- (Code fix: reopenTeacherSlotIfFree in lib/teacher-bookings/thread.ts.)
-- Safe to run more than once. Run on staging, then on production with the release.

-- 1) Preview: slots that will reopen
select a.id, a.teacher_id, a.availability_date, a.start_time, a.end_time
from public.teacher_session_availability a
where a.is_available = false
  and a.availability_date >= current_date
  and exists (
    select 1 from public.teacher_session_bookings b
    where b.availability_id = a.id
      and (b.status = 'declined' or (b.status = 'cancelled' and b.accepted_at is null))
  )
  and not exists (
    select 1 from public.teacher_session_bookings b
    where b.availability_id = a.id
      and b.status in ('pending', 'accepted')
  )
order by a.availability_date, a.start_time;

-- 2) Reopen them
update public.teacher_session_availability a
set is_available = true
where a.is_available = false
  and a.availability_date >= current_date
  and exists (
    select 1 from public.teacher_session_bookings b
    where b.availability_id = a.id
      and (b.status = 'declined' or (b.status = 'cancelled' and b.accepted_at is null))
  )
  and not exists (
    select 1 from public.teacher_session_bookings b
    where b.availability_id = a.id
      and b.status in ('pending', 'accepted')
  );
