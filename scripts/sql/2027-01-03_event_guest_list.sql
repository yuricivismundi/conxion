-- Event guest list for guests.
-- event_members RLS only shows a member their own row (hosts and admins see all), so on an event page
-- guests saw "1 person responded" (themselves) and a guest list with only themselves, even with
-- "Show guest list" on. This function returns the event's members to anyone who can see the event
-- when the host shows the guest list; hosts and admins always get it. It doesn't change any RLS.
-- Safe to run more than once.

create or replace function public.cx_event_members_visible(p_event_id uuid)
returns setof public.event_members
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_event record;
  v_is_host_or_admin boolean;
  v_can_see_event boolean;
begin
  if v_uid is null then
    return;
  end if;

  select e.id, e.host_user_id, e.status, e.visibility, coalesce(e.hidden_by_admin, false) as hidden,
         coalesce(e.show_guest_list, true) as show_guest_list
    into v_event
    from public.events e
   where e.id = p_event_id;
  if not found then
    return;
  end if;

  v_is_host_or_admin := v_event.host_user_id = v_uid or public.is_app_admin(v_uid);

  if v_is_host_or_admin then
    return query
      select m.* from public.event_members m
       where m.event_id = p_event_id
         and m.status in ('host', 'going', 'waitlist', 'interested', 'not_interested');
    return;
  end if;

  -- Same rule as the events_select_visible policy.
  v_can_see_event := v_event.status = 'published' and not v_event.hidden and (
    v_event.visibility = 'public'
    or exists (
      select 1 from public.event_members em
       where em.event_id = p_event_id and em.user_id = v_uid and em.status in ('host', 'going', 'waitlist')
    )
    or exists (
      select 1 from public.event_requests er
       where er.event_id = p_event_id and er.requester_id = v_uid and er.status = 'accepted'
    )
  );

  if not v_can_see_event then
    return;
  end if;

  if not v_event.show_guest_list then
    -- Guest list hidden by the host: only your own row, as before.
    return query
      select m.* from public.event_members m
       where m.event_id = p_event_id and m.user_id = v_uid;
    return;
  end if;

  return query
    select m.* from public.event_members m
     where m.event_id = p_event_id
       and (m.status in ('host', 'going', 'waitlist', 'interested') or m.user_id = v_uid);
end;
$$;

revoke all on function public.cx_event_members_visible(uuid) from public;
grant execute on function public.cx_event_members_visible(uuid) to authenticated;
