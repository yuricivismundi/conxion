-- Member moderation: suspend / unsuspend (reversible) and delete an account for good.
-- Used by Admin → Members (suspend, unsuspend, delete) and by Account settings → Delete account
-- (Apple requires in-app account deletion). Safe to re-run.

-- =========================================================
-- 1. Suspension
-- =========================================================
alter table public.profiles add column if not exists suspended_at timestamptz;
alter table public.profiles add column if not exists suspended_reason text;
alter table public.profiles add column if not exists suspended_by uuid;

create index if not exists profiles_suspended_at_idx
  on public.profiles (suspended_at)
  where suspended_at is not null;

-- A suspended member disappears from every profile read done with a member's or visitor's session
-- (Discover, search, profile, Dance Page, chat headers). "Restrictive" means it applies on top of the
-- existing read rules. The member can still read their own row; admins see everyone.
-- Two policies: visitors (anon) have no access to the admins table, so theirs doesn't look at it.
drop policy if exists profiles_hide_suspended on public.profiles;
drop policy if exists profiles_hide_suspended_anon on public.profiles;
drop policy if exists profiles_hide_suspended_members on public.profiles;

create policy profiles_hide_suspended_anon
  on public.profiles
  as restrictive
  for select
  to anon
  using (suspended_at is null);

create policy profiles_hide_suspended_members
  on public.profiles
  as restrictive
  for select
  to authenticated
  using (
    suspended_at is null
    or auth.uid() = user_id
    or exists (select 1 from public.admins a where a.user_id = auth.uid())
  );

-- =========================================================
-- 2. Delete a member's data (before their login is deleted)
-- =========================================================
-- Goes through every table in the public schema that has a member column (user_id, sender_id, host_user_id...):
--   * rows that belong to the member are deleted (their profile, trips, events, messages, requests, bookings...)
--   * on other people's rows, "decided by / reviewed by" links to the member are cleared
--   * moderation_logs and privacy_requests are kept as the record of what happened
-- If a delete is blocked by another table's link, the linked rows are removed and it is tried again
-- (up to 6 rounds). If something still blocks, nothing is deleted at all and the error names the tables.
-- Server only (service role): never callable from the app or the browser.

create or replace function public.admin_delete_member_data(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  clear_cols constant text[] := array[
    'decided_by', 'reviewed_by', 'cover_reviewed_by', 'organizer_verified_by', 'granted_by', 'blocked_by',
    'actor_id', 'actor_user_id', 'created_by', 'linked_member_user_id', 'linked_user_id', 'suspended_by'
  ];
  delete_cols constant text[] := array[
    'user_id', 'auth_user_id', 'host_user_id', 'sender_id', 'sender_user_id', 'recipient_id', 'recipient_user_id',
    'requester_id', 'requester_user_id', 'responder_user_id', 'teacher_id', 'student_id', 'teacher_user_id',
    'student_user_id', 'author_id', 'author_user_id', 'from_user_id', 'to_user_id', 'target_id', 'target_user_id',
    'reported_user_id', 'reporter_id', 'blocker_id', 'blocked_user_id', 'inviter_user_id', 'invitee_user_id',
    'peer_user_id', 'reactor_id', 'initiator_id', 'participant_user_id', 'member_id', 'owner_id'
  ];
  keep_tables constant text[] := array['moderation_logs', 'privacy_requests'];
  r record;
  fk record;
  targets text[] := '{}';
  failed text[] := '{}';
  tc text;
  t text;
  c text;
  n bigint;
  done jsonb := '{}'::jsonb;
  cleared jsonb := '{}'::jsonb;
begin
  if p_user_id is null then
    raise exception 'user_id_required';
  end if;

  -- References can't be edited or deleted after 15 days (triggers). Account deletion is the exception:
  -- switch those checks off for this transaction only; they come back on at the end (or on any error).
  if to_regclass('public.references') is not null then
    execute 'alter table public."references" disable trigger user';
  end if;

  for r in
    select col.table_name, col.column_name, col.is_nullable
    from information_schema.columns col
    join information_schema.tables tab
      on tab.table_schema = col.table_schema and tab.table_name = col.table_name and tab.table_type = 'BASE TABLE'
    where col.table_schema = 'public'
      and col.data_type = 'uuid'
      and (col.column_name = any(clear_cols) or col.column_name = any(delete_cols))
      and col.table_name <> all(keep_tables)
    order by col.table_name, col.column_name
  loop
    if r.column_name = any(clear_cols) and r.is_nullable = 'YES' then
      execute format('update public.%I set %I = null where %I = $1', r.table_name, r.column_name, r.column_name)
        using p_user_id;
      get diagnostics n = row_count;
      if n > 0 then
        cleared := cleared || jsonb_build_object(r.table_name || '.' || r.column_name, n);
      end if;
    else
      targets := targets || (r.table_name || '.' || r.column_name);
    end if;
  end loop;

  for attempt in 1..6 loop
    failed := '{}';
    foreach tc in array targets loop
      t := split_part(tc, '.', 1);
      c := split_part(tc, '.', 2);
      begin
        execute format('delete from public.%I where %I = $1', t, c) using p_user_id;
        get diagnostics n = row_count;
        if n > 0 then
          done := done || jsonb_build_object(tc, coalesce((done ->> tc)::bigint, 0) + n);
        end if;
      exception when foreign_key_violation then
        failed := failed || tc;
        -- Remove other tables' rows that point at the rows we are deleting (links without "on delete cascade").
        for fk in
          select child.relname as child_table, child_att.attname as child_col, parent_att.attname as parent_col
          from pg_constraint con
          join pg_class child on child.oid = con.conrelid
          join pg_namespace child_ns on child_ns.oid = child.relnamespace and child_ns.nspname = 'public'
          join pg_class parent on parent.oid = con.confrelid and parent.relname = t
          join pg_namespace parent_ns on parent_ns.oid = parent.relnamespace and parent_ns.nspname = 'public'
          join pg_attribute child_att on child_att.attrelid = con.conrelid and child_att.attnum = con.conkey[1]
          join pg_attribute parent_att on parent_att.attrelid = con.confrelid and parent_att.attnum = con.confkey[1]
          where con.contype = 'f'
            and cardinality(con.conkey) = 1
            and con.confdeltype in ('a', 'r')
        loop
          begin
            execute format(
              'delete from public.%I where %I in (select %I from public.%I where %I = $1)',
              fk.child_table, fk.child_col, fk.parent_col, t, c
            ) using p_user_id;
          exception when foreign_key_violation then
            null; -- tried again next round
          end;
        end loop;
      end;
    end loop;
    exit when cardinality(failed) = 0;
    targets := failed;
  end loop;

  if cardinality(failed) > 0 then
    raise exception 'member_delete_blocked: %', array_to_string(failed, ', ');
  end if;

  if to_regclass('public.references') is not null then
    execute 'alter table public."references" enable trigger user';
  end if;

  return jsonb_build_object('ok', true, 'deleted', done, 'cleared', cleared);
end;
$function$;

revoke all on function public.admin_delete_member_data(uuid) from public;
revoke all on function public.admin_delete_member_data(uuid) from anon, authenticated;
grant execute on function public.admin_delete_member_data(uuid) to service_role;

-- Check: both should be true.
select
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'profiles' and column_name = 'suspended_at') as suspension_ready,
  exists (select 1 from pg_proc where proname = 'admin_delete_member_data') as delete_ready;
