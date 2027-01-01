-- Fix: admins could not Resolve or Dismiss reports.
-- moderate_report() sets status 'resolved' / 'dismissed', but the reports table only allowed
-- 'open', 'reviewing', 'closed', so every Resolve/Dismiss failed with
-- "violates check constraint reports_status_check". App Store rule 1.2 needs reports acted on. Safe to re-run.

alter table public.reports drop constraint if exists reports_status_check;
alter table public.reports
  add constraint reports_status_check
  check (status in ('open', 'reviewing', 'resolved', 'dismissed', 'closed'));

-- Check: should list the five statuses.
select pg_get_constraintdef(oid) as reports_status_rule
from pg_constraint
where conname = 'reports_status_check' and conrelid = 'public.reports'::regclass;
