-- Guards: (1) a log of non-essential emails so booking emails never eat the daily quota that
-- login codes need; (2) hosting photos are reviewed by an admin before anyone sees them.
-- Needs 2026-12-18_hosting_photo.sql first. Safe to re-run.

-- 1. Email send log (server-only)
create table if not exists public.email_send_log (
  id bigserial primary key,
  kind text not null,
  recipient_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists email_send_log_day_idx on public.email_send_log (created_at desc);
create index if not exists email_send_log_recipient_idx on public.email_send_log (recipient_id, created_at desc);
alter table public.email_send_log enable row level security;
revoke all on public.email_send_log from anon, authenticated;

-- 2. Hosting photo review: any new/changed photo goes back to 'pending'; members can't approve themselves.
alter table public.profiles add column if not exists hosting_photo_status text;

create or replace function public.cx_guard_hosting_photo_status()
returns trigger
language plpgsql
as $function$
begin
  if new.hosting_photo_url is distinct from old.hosting_photo_url then
    new.hosting_photo_status := case when new.hosting_photo_url is null then null else 'pending' end;
  elsif new.hosting_photo_status is distinct from old.hosting_photo_status
        and coalesce(auth.role(), '') <> 'service_role' then
    new.hosting_photo_status := old.hosting_photo_status;
  end if;
  return new;
end;
$function$;

drop trigger if exists trg_guard_hosting_photo_status on public.profiles;
create trigger trg_guard_hosting_photo_status
  before update on public.profiles
  for each row execute function public.cx_guard_hosting_photo_status();

-- Photos already uploaded wait for review.
update public.profiles set hosting_photo_status = 'pending'
where hosting_photo_url is not null and hosting_photo_status is null;
