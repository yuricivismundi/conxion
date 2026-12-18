-- AI usage log: every flyer read is counted, so the app can cap reads per member and per day.
-- Only the server (service key) reads or writes it. Safe to re-run.
create table if not exists public.ai_usage (
  id bigserial primary key,
  user_id uuid references auth.users(id) on delete set null,
  feature text not null,
  ok boolean not null default true,
  input_tokens integer,
  output_tokens integer,
  created_at timestamptz not null default now()
);
create index if not exists ai_usage_feature_day_idx on public.ai_usage (feature, created_at desc);
create index if not exists ai_usage_user_day_idx on public.ai_usage (user_id, feature, created_at desc);
alter table public.ai_usage enable row level security;
revoke all on public.ai_usage from anon, authenticated;

-- Daily cost check (rough, Haiku-class pricing): select * from public.ai_usage_daily;
create or replace view public.ai_usage_daily as
select date_trunc('day', created_at)::date as day,
       feature,
       count(*) as reads,
       count(distinct user_id) as members,
       sum(coalesce(input_tokens, 0)) as input_tokens,
       sum(coalesce(output_tokens, 0)) as output_tokens
from public.ai_usage
group by 1, 2
order by 1 desc;
revoke all on public.ai_usage_daily from anon, authenticated;
