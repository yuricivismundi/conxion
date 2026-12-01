-- Signed-out visitors opening a shared link to an imported (curated) event see who organizes it,
-- the original post / ticket link and the venue address. That's public info anyway (it was
-- listed from a public post) and it builds trust with organizers. Member-created events are
-- unchanged: links and address stay visible to members only.
-- The result columns change, so the function is dropped and recreated. Safe to re-run.

drop function if exists public.get_public_event_lite(uuid);

create function public.get_public_event_lite(p_event_id uuid)
returns table(
  id uuid, host_user_id uuid, title text, description text, event_type text, styles text[],
  visibility text, event_access_type text, chat_mode text, max_members integer,
  city text, country text, venue_name text, venue_address text,
  starts_at timestamp with time zone, ends_at timestamp with time zone, capacity integer,
  cover_url text, cover_status text, cover_reviewed_by uuid, cover_reviewed_at timestamp with time zone,
  cover_review_note text, hidden_by_admin boolean, hidden_reason text, links jsonb, status text,
  invite_token text, created_at timestamp with time zone, updated_at timestamp with time zone,
  curated boolean, organizer_name text
)
language sql
stable
security definer
set search_path = public
as $$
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
    case when coalesce(e.curated, false) then e.venue_address else null::text end as venue_address,
    e.starts_at,
    e.ends_at,
    e.capacity,
    case when coalesce(e.cover_status, 'pending') = 'approved' then e.cover_url else null end as cover_url,
    coalesce(e.cover_status, 'pending') as cover_status,
    e.cover_reviewed_by,
    e.cover_reviewed_at,
    e.cover_review_note,
    coalesce(e.hidden_by_admin, false) as hidden_by_admin,
    e.hidden_reason,
    case when coalesce(e.curated, false) then coalesce(e.links, '[]'::jsonb) else '[]'::jsonb end as links,
    e.status,
    null::text as invite_token,
    e.created_at,
    e.updated_at,
    coalesce(e.curated, false) as curated,
    e.organizer_name
  from public.events e
  where e.id = p_event_id
    and e.status = 'published'
    and e.event_access_type in ('public', 'request', 'private_group')
    and coalesce(e.hidden_by_admin, false) = false
  limit 1;
$$;

grant execute on function public.get_public_event_lite(uuid) to anon, authenticated;

notify pgrst, 'reload schema';
