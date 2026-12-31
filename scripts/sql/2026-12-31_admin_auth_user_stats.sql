-- Admin Console: member counts straight from auth.users, in one query.
-- The console used the auth admin API (listUsers, page by page). On staging it fails
-- ("Database error finding users"), so Members showed 0. This function needs no paging and
-- only the server (service role) can call it. Safe to re-run.
--
-- Returns: { total, billing_statuses: { "<status>": count, ... }, recent_created_at: [timestamps since p_since] }

create or replace function public.admin_auth_user_stats(
  p_since timestamptz default now() - interval '63 days'
)
returns jsonb
language sql
stable
security definer
set search_path = public, auth
as $function$
  select jsonb_build_object(
    'total', (
      select count(*) from auth.users u where u.deleted_at is null
    ),
    'billing_statuses', coalesce((
      select jsonb_object_agg(s.status, s.n)
      from (
        select u.raw_user_meta_data ->> 'billing_pro_status' as status, count(*) as n
        from auth.users u
        where u.deleted_at is null
          and u.raw_user_meta_data ->> 'billing_pro_status' is not null
        group by 1
      ) s
    ), '{}'::jsonb),
    'recent_created_at', coalesce((
      select jsonb_agg(u.created_at order by u.created_at)
      from auth.users u
      where u.deleted_at is null
        and u.created_at >= p_since
    ), '[]'::jsonb)
  );
$function$;

-- Server only: members' sign-up data is not for the browser.
revoke all on function public.admin_auth_user_stats(timestamptz) from public;
revoke all on function public.admin_auth_user_stats(timestamptz) from anon, authenticated;
grant execute on function public.admin_auth_user_stats(timestamptz) to service_role;

-- Check: should show your real member count.
select public.admin_auth_user_stats() ->> 'total' as members;
