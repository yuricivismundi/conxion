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

-- check
select count(*) filter (where curated) as curated_events,
       count(*) filter (where curated and organizer_name is null) as curated_without_organizer
from public.events;
