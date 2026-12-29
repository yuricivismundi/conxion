-- Weekly event collector.
-- The scheduled job (/api/cron/collect) reads each city's public listings once a week and saves
-- what's new here. Nothing is published until an admin imports it on /admin/events/import.
-- Only the server (service key) reads or writes these tables. Safe to re-run.

create table if not exists public.event_collector_queue (
  id uuid primary key default gen_random_uuid(),
  city_key text not null,            -- collector city that found it (sources.ts key)
  city text not null,                -- the event's own city (festivals can be elsewhere in the country)
  event_date date not null,
  title text not null,
  payload jsonb not null,            -- the importer's row format
  source_url text,
  status text not null default 'pending',
  found_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid references auth.users(id) on delete set null
);

alter table public.event_collector_queue drop constraint if exists event_collector_queue_status_chk;
alter table public.event_collector_queue
  add constraint event_collector_queue_status_chk check (status in ('pending', 'imported', 'skipped'));

create index if not exists event_collector_queue_status_idx on public.event_collector_queue (status, city_key, event_date);
create index if not exists event_collector_queue_found_idx on public.event_collector_queue (found_at desc);

alter table public.event_collector_queue enable row level security;
revoke all on public.event_collector_queue from anon, authenticated;

create table if not exists public.event_collector_runs (
  city_key text primary key,
  last_started_at timestamptz,
  last_finished_at timestamptz,
  last_found integer,
  last_new integer,
  last_error text
);

alter table public.event_collector_runs enable row level security;
revoke all on public.event_collector_runs from anon, authenticated;

-- Check after a few days:
-- select * from public.event_collector_runs order by last_started_at desc;
-- select city_key, status, count(*) from public.event_collector_queue group by 1, 2 order by 1, 2;
