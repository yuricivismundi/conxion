-- Admins (who import the city calendars) have no practical cap on active events.
-- Everyone else keeps their limits. Same function as 2026-10-20_early_access_free.sql, admin cap raised. Safe to re-run.
create or replace function public.active_event_limit_for_user(p_user_id uuid)
returns integer
language plpgsql
stable
set search_path = public
as $function$
declare
  v_pro_status text := null;
begin
  if public.is_app_admin(p_user_id) then
    return 100000;
  end if;

  -- Verified organizers keep their higher cap (production behaviour).
  if public.is_organizer_verified(p_user_id) then
    return 25;
  end if;

  if public.is_early_access() then
    return 5;
  end if;

  select lower(trim(coalesce(u.raw_user_meta_data ->> 'billing_pro_status', '')))
    into v_pro_status
  from auth.users u
  where u.id = p_user_id
  limit 1;

  if coalesce(v_pro_status, '') in ('trialing', 'active', 'past_due') then
    return 5;
  end if;

  return 3;
end;
$function$;
