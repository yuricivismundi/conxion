-- Public (signed-out) events list: upcoming events first.
-- The list was ordered oldest first with a 400-row limit, so visitors saw events that ended months ago,
-- and once enough old events exist, upcoming ones would be cut off. Same function and grants, only the order changes.
-- Safe to re-run.

create or replace function public.list_public_events_lite(
  p_limit integer default 300
)
returns table (
  id uuid,
  host_user_id uuid,
  title text,
  description text,
  event_type text,
  styles text[],
  visibility text,
  event_access_type text,
  chat_mode text,
  max_members integer,
  city text,
  country text,
  venue_name text,
  venue_address text,
  starts_at timestamptz,
  ends_at timestamptz,
  capacity integer,
  cover_url text,
  cover_status text,
  cover_reviewed_by uuid,
  cover_reviewed_at timestamptz,
  cover_review_note text,
  hidden_by_admin boolean,
  hidden_reason text,
  links jsonb,
  status text,
  invite_token text,
  created_at timestamptz,
  updated_at timestamptz
)
language sql
security definer
set search_path = public
as $function$
  select
    e.id,
    e.host_user_id,
    e.title,
    e.description,
    e.event_type,
    coalesce(e.styles, '{}'::text[]) as styles,
    e.visibility,
    e.event_access_type,
    e.chat_mode,
    e.max_members,
    e.city,
    e.country,
    e.venue_name,
    null::text as venue_address,
    e.starts_at,
    e.ends_at,
    e.capacity,
    case
      when coalesce(e.cover_status, 'pending') = 'approved' then e.cover_url
      when e.cover_url is null then null
      else null
    end as cover_url,
    coalesce(e.cover_status, 'pending') as cover_status,
    e.cover_reviewed_by,
    e.cover_reviewed_at,
    e.cover_review_note,
    coalesce(e.hidden_by_admin, false) as hidden_by_admin,
    e.hidden_reason,
    '[]'::jsonb as links,
    e.status,
    null::text as invite_token,
    e.created_at,
    e.updated_at
  from public.events e
  where e.status = 'published'
    and e.event_access_type in ('public', 'request')
    and coalesce(e.hidden_by_admin, false) = false
  -- Upcoming first (soonest on top), then past ones. Before, the oldest events filled the limit.
  order by (e.ends_at < now()) asc, e.starts_at asc
  limit greatest(1, least(coalesce(p_limit, 300), 500));
$function$;
