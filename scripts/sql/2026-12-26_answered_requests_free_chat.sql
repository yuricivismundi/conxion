-- Answered requests open the chat for free (both people). Activations are only for cold starts.
-- 1) cx_thread_message_unlocked: an accepted private-class booking unlocks the chat; an inquiry answered with
--    shared info unlocks it for BOTH sides (was: one follow-up for the asker, teacher locked).
-- 2) cx_send_inbox_message: no activation (and no active-chat cap) when the thread comes from an accepted
--    connection or an answered request (info shared, booking/hosting/trip/activity accepted).
-- 3) Groups: members can post in a discussion group (only the organiser in a broadcast group). Before, a new
--    group could never get its first message ("thread_not_accepted"). Group and event chats never use
--    conversation starts; group daily caps (cx_check_group_message_allowed) apply.
-- Based on the 2026-06-21 baseline definitions. Safe to re-run.

-- Group message check: the old version read profiles.plan, which doesn't exist ("column plan does not exist"),
-- so every group message failed once groups were unlocked. Same rules, fixed limits (100/person, 500/group a day).
create or replace function public.cx_check_group_message_allowed(p_group_id uuid, p_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_is_owner  boolean;
  v_chat_mode text;
begin
  select chat_mode, (host_user_id = p_user_id)
    into v_chat_mode, v_is_owner
  from public.groups
  where id = p_group_id;

  if v_chat_mode = 'broadcast' and not coalesce(v_is_owner, false) then
    raise exception 'broadcast_only_owner';
  end if;

  if public.cx_group_user_messages_today(p_group_id, p_user_id) >= 100 then
    raise exception 'group_user_daily_limit_reached';
  end if;

  if public.cx_group_messages_today(p_group_id) >= 500 then
    raise exception 'group_daily_limit_reached';
  end if;

  return true;
end;
$$;

CREATE OR REPLACE FUNCTION public.cx_thread_message_unlocked(p_thread_id uuid, p_user_id uuid) RETURNS boolean
    LANGUAGE sql STABLE
    SET search_path TO 'public'
    AS $$
  with participant as (
    select exists (
      select 1
      from public.thread_participants tp
      where tp.thread_id = p_thread_id
        and tp.user_id = p_user_id
    ) as ok
  ),
  event_thread_access as (
    select exists (
      select 1
      from public.threads t
      join public.events e on e.id = t.event_id
      join public.event_members em on em.event_id = e.id and em.user_id = p_user_id
      where t.id = p_thread_id
        and t.thread_type = 'event'
        and e.status = 'published'
        and coalesce(e.hidden_by_admin, false) = false
        and em.status in ('host', 'going', 'waitlist')
    ) as ok
  ),
  group_thread_access as (
    select exists (
      select 1
      from public.threads t
      join public.groups g on g.id = t.group_id
      join public.group_members gm on gm.group_id = g.id and gm.user_id = p_user_id
      where t.id = p_thread_id
        and t.thread_type = 'group'
        and (g.chat_mode = 'discussion' or g.host_user_id = p_user_id)
    ) as ok
  ),
  service_inquiry_state as (
    select
      exists (
        select 1
        from public.thread_contexts tc
        where tc.thread_id = p_thread_id
          and tc.context_tag = 'service_inquiry'
      ) as has_service_inquiry,
      exists (
        select 1
        from public.thread_contexts tc
        where tc.thread_id = p_thread_id
          and tc.context_tag = 'service_inquiry'
          and tc.status_tag in ('active', 'info_shared')
      ) as service_active,
      exists (
        select 1
        from public.thread_contexts tc
        join public.service_inquiry_threads sit
          on sit.thread_id = tc.thread_id
         and tc.source_table = 'service_inquiries'
         and tc.source_id = sit.inquiry_id
        join public.service_inquiries si on si.id = sit.inquiry_id
        where tc.thread_id = p_thread_id
          and tc.context_tag = 'service_inquiry'
          and tc.status_tag = 'info_shared'
          and si.requester_id = p_user_id
          and sit.requester_followup_used = false
      ) as requester_free_followup
  ),
  unlock_sources as (
    select
      exists (
        select 1
        from public.thread_contexts tc
        where tc.thread_id = p_thread_id
          and tc.context_tag in ('connection_request', 'trip_join_request', 'hosting_request', 'event_chat', 'activity', 'teacher_booking')
          and tc.status_tag in ('accepted', 'active', 'completed')
      ) as has_non_service_unlock_context,
      exists (
        select 1
        from public.threads t
        join public.connections c on c.id = t.connection_id
        where t.id = p_thread_id
          and (c.requester_id = p_user_id or c.target_id = p_user_id)
          and c.status = 'accepted'
          and c.blocked_by is null
      ) as has_accepted_thread_connection,
      exists (
        select 1
        from public.thread_contexts tc
        join public.connections c
          on tc.source_table = 'connections'
         and tc.source_id = c.id
        where tc.thread_id = p_thread_id
          and (c.requester_id = p_user_id or c.target_id = p_user_id)
          and c.status = 'accepted'
          and c.blocked_by is null
      ) as has_accepted_context_connection,
      exists (
        select 1
        from public.thread_messages tm
        where tm.thread_id = p_thread_id
          and coalesce(tm.message_type, 'text') = 'text'
      ) as has_text_history,
      exists (
        select 1
        from public.thread_contexts tc
        join public.connections c
          on tc.source_table = 'connections'
         and tc.source_id = c.id
        where tc.thread_id = p_thread_id
          and (c.status = 'blocked' or c.blocked_by is not null)
      ) as has_blocked_connection
  )
  select
    (select ok from participant)
    and not (select has_blocked_connection from unlock_sources)
    and (
      (select ok from event_thread_access)
      or (select ok from group_thread_access)
      or (select service_active from service_inquiry_state)
      or (select requester_free_followup from service_inquiry_state)
      or (select has_non_service_unlock_context from unlock_sources)
      or (select has_accepted_thread_connection from unlock_sources)
      or (select has_accepted_context_connection from unlock_sources)
      or (
        not (select has_service_inquiry from service_inquiry_state)
        and (select has_text_history from unlock_sources)
      )
    )
$$;

CREATE OR REPLACE FUNCTION public.cx_send_inbox_message(p_thread_id uuid DEFAULT NULL::uuid, p_connection_id uuid DEFAULT NULL::uuid, p_body text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_user uuid := auth.uid();
  v_clean_body text := trim(coalesce(p_body, ''));
  v_thread public.threads%rowtype;
  v_connection public.connections%rowtype;
  v_tracking_thread_id uuid;
  v_cycle public.user_messaging_cycles%rowtype;
  v_tp public.thread_participants%rowtype;
  v_current_active integer := 0;
  v_needs_activation boolean := false;
  v_activation_reused boolean := false;
  v_activated boolean := false;
  v_unlocked boolean := false;
  v_message_thread_id uuid;
  v_peer_id uuid;
  v_now timestamptz := now();
  v_has_live_activation boolean := false;
  v_previous_state text;
  v_request_open boolean := false;
begin
  if v_user is null then
    raise exception 'not_authenticated';
  end if;
  if p_thread_id is null and p_connection_id is null then
    raise exception 'thread_or_connection_required';
  end if;
  if length(v_clean_body) < 1 or length(v_clean_body) > 1000 then
    raise exception 'Message length invalid';
  end if;

  if p_thread_id is not null then
    select *
      into v_thread
    from public.threads
    where id = p_thread_id
    limit 1;

    if not found then
      raise exception 'thread_not_found';
    end if;

    if not exists (
      select 1
      from public.thread_participants tp
      where tp.thread_id = v_thread.id
        and tp.user_id = v_user
    ) then
      raise exception 'no_permission_for_thread';
    end if;
  end if;

  if p_connection_id is not null then
    select *
      into v_connection
    from public.connections
    where id = p_connection_id
      and (requester_id = v_user or target_id = v_user)
    limit 1;

    if not found then
      raise exception 'no_permission_for_connection';
    end if;
  elsif v_thread.connection_id is not null then
    select *
      into v_connection
    from public.connections
    where id = v_thread.connection_id
      and (requester_id = v_user or target_id = v_user)
    limit 1;
  elsif v_thread.id is not null then
    select c.*
      into v_connection
    from public.thread_contexts tc
    join public.connections c on c.id = tc.source_id
    where tc.thread_id = v_thread.id
      and tc.source_table = 'connections'
      and (c.requester_id = v_user or c.target_id = v_user)
    order by tc.updated_at desc
    limit 1;
  end if;

  if v_connection.id is not null and (coalesce(v_connection.status::text, '') <> 'accepted' or v_connection.blocked_by is not null) then
    raise exception 'thread_not_accepted';
  end if;

  if v_thread.id is not null then
    v_tracking_thread_id := v_thread.id;
  elsif v_connection.id is not null then
    select tc.thread_id
      into v_tracking_thread_id
    from public.thread_contexts tc
    where tc.source_table = 'connections'
      and tc.source_id = v_connection.id
    order by tc.updated_at desc
    limit 1;

    if v_tracking_thread_id is null then
      v_tracking_thread_id := public.cx_ensure_pair_thread(v_connection.requester_id, v_connection.target_id, v_user);
      perform public.cx_upsert_thread_context(
        p_thread_id => v_tracking_thread_id,
        p_source_table => 'connections',
        p_source_id => v_connection.id,
        p_context_tag => 'connection_request',
        p_status_tag => case when lower(trim(coalesce(v_connection.status::text, 'accepted'))) in ('pending', 'accepted', 'declined', 'cancelled') then lower(trim(coalesce(v_connection.status::text, 'accepted'))) else 'accepted' end,
        p_title => 'Connection request',
        p_requester_id => v_connection.requester_id,
        p_recipient_id => v_connection.target_id,
        p_metadata => '{}'::jsonb
      );
    end if;
  end if;

  if v_tracking_thread_id is null then
    raise exception 'thread_not_found';
  end if;

  if v_connection.id is not null then
    v_peer_id := case when v_connection.requester_id = v_user then v_connection.target_id else v_connection.requester_id end;
    insert into public.thread_participants (thread_id, user_id, role)
    values
      (v_tracking_thread_id, v_user, 'member'),
      (v_tracking_thread_id, v_peer_id, 'member')
    on conflict (thread_id, user_id) do nothing;
  end if;

  select *
    into v_tp
  from public.thread_participants
  where thread_id = v_tracking_thread_id
    and user_id = v_user
  limit 1;

  if not found then
    raise exception 'no_permission_for_thread';
  end if;

  v_previous_state := coalesce(v_tp.messaging_state, 'inactive');

  if v_connection.id is not null then
    v_unlocked := true;
  else
    v_unlocked := public.cx_thread_message_unlocked(v_tracking_thread_id, v_user);
  end if;

  if not v_unlocked then
    raise exception 'thread_not_accepted';
  end if;

  -- Group chats: broadcast rule + daily caps.
  if v_thread.thread_type = 'group' and v_thread.group_id is not null then
    perform public.cx_check_group_message_allowed(v_thread.group_id, v_user);
  end if;

  -- Answered requests, accepted connections, groups and event chats: no activation, no active-chat cap.
  v_request_open := v_connection.id is not null
    or coalesce(v_thread.thread_type, '') in ('group', 'event')
    or exists (
      select 1
      from public.thread_contexts tc
      where tc.thread_id = v_tracking_thread_id
        and (
          (tc.context_tag = 'service_inquiry' and tc.status_tag in ('active', 'info_shared'))
          or (tc.context_tag in ('connection_request', 'teacher_booking', 'hosting_request', 'trip_join_request', 'activity')
              and tc.status_tag in ('accepted', 'active', 'completed'))
        )
    );

  v_cycle := public.cx_ensure_user_messaging_cycle(v_user, v_now);
  v_current_active := public.cx_count_user_active_threads(v_user);
  v_has_live_activation := case
    when v_tp.activation_cycle_end is not null then v_tp.activation_cycle_end > v_now
    else coalesce(v_tp.activation_cycle_start is not null or v_tp.activated_at is not null, false)
  end;
  v_needs_activation := not v_has_live_activation and not v_request_open;
  v_activation_reused := not v_needs_activation;

  if not v_request_open and (coalesce(v_tp.messaging_state, 'inactive') <> 'active' or v_tp.archived_at is not null or v_needs_activation) then
    if v_current_active >= v_cycle.concurrent_active_limit then
      raise exception 'concurrent_active_limit_reached';
    end if;
  end if;

  if v_needs_activation then
    if v_cycle.monthly_activations_used >= v_cycle.monthly_activation_limit then
      raise exception 'monthly_activation_limit_reached';
    end if;

    update public.user_messaging_cycles
       set monthly_activations_used = monthly_activations_used + 1,
           updated_at = v_now
     where user_id = v_user
       and cycle_start = v_cycle.cycle_start
    returning * into v_cycle;

    v_activated := true;
  end if;

  update public.thread_participants
     set messaging_state = 'active',
         archived_at = null,
         activated_at = case when v_needs_activation then v_now else coalesce(activated_at, v_now) end,
         activation_cycle_start = case when v_needs_activation then v_now else coalesce(activation_cycle_start, activated_at, v_now) end,
         activation_cycle_end = case when v_needs_activation then v_now + interval '1 month' else activation_cycle_end end,
         state_changed_at = v_now,
         last_read_at = v_now
   where thread_id = v_tracking_thread_id
     and user_id = v_user
  returning * into v_tp;

  if v_previous_state is distinct from 'active' or v_needs_activation then
    perform public.cx_log_thread_status(
      p_thread_id => v_tracking_thread_id,
      p_participant_user_id => v_user,
      p_actor_user_id => v_user,
      p_context_type => 'messaging',
      p_event_type => case when v_needs_activation then 'thread_activated' else 'thread_reactivated' end,
      p_from_status => v_previous_state,
      p_to_status => 'active',
      p_metadata => jsonb_build_object(
        'activationConsumed', v_needs_activation,
        'activationStart', coalesce(v_tp.activation_cycle_start, v_tp.activated_at),
        'activationEnd', v_tp.activation_cycle_end
      )
    );
  end if;

  if p_thread_id is null and v_connection.id is not null then
    perform public.send_message(v_connection.id, v_clean_body);
    update public.threads
       set last_message_at = v_now,
           updated_at = v_now
     where id = v_tracking_thread_id;
    v_message_thread_id := v_tracking_thread_id;
  else
    insert into public.thread_messages (thread_id, sender_id, body)
    values (v_tracking_thread_id, v_user, v_clean_body)
    returning thread_id into v_message_thread_id;
  end if;

  return jsonb_build_object(
    'ok', true,
    'threadId', v_tracking_thread_id,
    'messageThreadId', v_message_thread_id,
    'activated', v_activated,
    'activationReused', v_activation_reused,
    'messagingState', 'active',
    'activatedAt', v_tp.activated_at,
    'activationStart', coalesce(v_tp.activation_cycle_start, v_tp.activated_at),
    'activationEnd', v_tp.activation_cycle_end,
    'plan', v_cycle.plan,
    'cycleStart', v_cycle.cycle_start,
    'cycleEnd', v_cycle.cycle_end,
    'monthlyLimit', v_cycle.monthly_activation_limit,
    'monthlyUsed', v_cycle.monthly_activations_used,
    'activeLimit', v_cycle.concurrent_active_limit,
    'activeCount', public.cx_count_user_active_threads(v_user)
  );
end;
$$;

