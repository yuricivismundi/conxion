-- Early access: unlimited chat activations and active chats for everyone.
-- During the free beta the monthly activation counter only added friction ("reactivate chat",
-- "0/30 resets Dec 1") and protected nothing. Anti-spam rules stay as they are:
--   - free text only after a request is accepted (cx_enforce_thread_text_unlock)
--   - 100 messages per person per day (bump_thread_message_daily_limit)
-- When early access ends, is_early_access() returns false and the free limit goes back to 10.
-- Safe to re-run.

create or replace function public.cx_ensure_user_messaging_cycle(
  p_user_id uuid,
  p_at timestamp with time zone default now()
)
returns public.user_messaging_cycles
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_cycle_start date;
  v_cycle_end date;
  v_plan text := 'free';
  v_free_limit integer := case when public.is_early_access() then 1000000 else 10 end;
  v_monthly_limit integer := null;
  v_concurrent_limit integer := null;
  v_row public.user_messaging_cycles%rowtype;
begin
  if p_user_id is null then
    raise exception 'user_required';
  end if;

  select cycle_start, cycle_end
    into v_cycle_start, v_cycle_end
  from public.cx_messaging_cycle_bounds(p_at);

  select
    coalesce(plan, 'free'),
    case
      when coalesce(plan, 'free') = 'premium' then coalesce(monthly_activation_limit, 1000000)
      else coalesce(monthly_activation_limit, v_free_limit)
    end,
    case
      when coalesce(plan, 'free') = 'premium' then coalesce(concurrent_active_limit, 1000000)
      else coalesce(concurrent_active_limit, v_free_limit)
    end
  into v_plan, v_monthly_limit, v_concurrent_limit
  from public.user_messaging_plans
  where user_id = p_user_id
  limit 1;

  v_plan := coalesce(v_plan, 'free');
  v_monthly_limit := coalesce(v_monthly_limit, case when v_plan = 'premium' then 1000000 else v_free_limit end);
  v_concurrent_limit := coalesce(v_concurrent_limit, case when v_plan = 'premium' then 1000000 else v_free_limit end);

  insert into public.user_messaging_cycles (
    user_id,
    cycle_start,
    cycle_end,
    plan,
    monthly_activation_limit,
    concurrent_active_limit
  )
  values (
    p_user_id,
    v_cycle_start,
    v_cycle_end,
    v_plan,
    v_monthly_limit,
    v_concurrent_limit
  )
  on conflict (user_id, cycle_start)
  do update set
    cycle_end = excluded.cycle_end,
    plan = excluded.plan,
    monthly_activation_limit = excluded.monthly_activation_limit,
    concurrent_active_limit = excluded.concurrent_active_limit,
    updated_at = now()
  returning * into v_row;

  return v_row;
end;
$function$;


-- Apply the new limit to the current cycle right away (instead of waiting for each member's next send).
update public.user_messaging_cycles c
   set monthly_activation_limit = 1000000,
       concurrent_active_limit = 1000000,
       updated_at = now()
 where public.is_early_access()
   and c.cycle_end >= current_date
   and coalesce(c.plan, 'free') = 'free';
