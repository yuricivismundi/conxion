import { NextResponse } from "next/server";
import { normalizeImportRow, type ImportEventInput } from "@/lib/events/bulk-import";
import { getSupabaseServiceClient } from "@/lib/supabase/service-role";
import { getBearerToken, getSupabaseUserClient } from "@/lib/supabase/user-server-client";

// Admin-only: create up to 100 public events in one go. Events are hosted by the admin
// account (via the regular create_event RPC), deduplicated on title + start time.

type ImportResult = { index: number; title: string; status: "created" | "duplicate" | "updated" | "invalid" | "error"; eventId?: string; error?: string };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function markCurated(service: any, eventId: string, hostUserId: string, organizerName: string | null) {
  // Show the real organizer, not the importing admin (needs scripts/sql/2026-11-21_events_curated_organizer.sql).
  const { error } = await service.from("events").update({ curated: true, organizer_name: organizerName }).eq("id", eventId);
  if (error) return `curated fields not saved (run the 2026-11-21 SQL): ${error.message}`;
  // create_event adds the creator as a "host" attendee; the admin isn't attending.
  await service.from("event_members").delete().eq("event_id", eventId).eq("user_id", hostUserId).eq("status", "host");
  return null;
}

export async function POST(req: Request) {
  try {
    const token = getBearerToken(req);
    if (!token) return NextResponse.json({ ok: false, error: "Missing auth token." }, { status: 401 });
    const userClient = getSupabaseUserClient(token);
    const { data: authData, error: authErr } = await userClient.auth.getUser(token);
    if (authErr || !authData.user) return NextResponse.json({ ok: false, error: "Invalid auth token." }, { status: 401 });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const service = getSupabaseServiceClient() as any;
    const { data: adminRow } = await service.from("admins").select("user_id").eq("user_id", authData.user.id).maybeSingle();
    if (!adminRow) return NextResponse.json({ ok: false, error: "Not authorized." }, { status: 403 });

    const body = (await req.json().catch(() => null)) as { events?: unknown } | null;
    const inputs = Array.isArray(body?.events) ? (body!.events as ImportEventInput[]) : [];
    if (inputs.length === 0) return NextResponse.json({ ok: false, error: "No events." }, { status: 400 });
    if (inputs.length > 100) return NextResponse.json({ ok: false, error: "Max 100 events per import." }, { status: 400 });

    const parsed = inputs.map((input, i) => normalizeImportRow(input, i));
    const starts = parsed.map((p) => p.row?.startsAt).filter((v): v is string => Boolean(v));
    const existingKeys = new Map<string, { id: string; host: string }>();
    if (starts.length > 0) {
      const { data: existing } = await service.from("events").select("id,title,starts_at,host_user_id").in("starts_at", starts);
      for (const e of (existing ?? []) as Array<{ id: string; title: string; starts_at: string; host_user_id: string }>) {
        existingKeys.set(`${e.title.trim().toLowerCase()}|${new Date(e.starts_at).toISOString()}`, { id: e.id, host: e.host_user_id });
      }
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rpcClient = userClient as any;
    const results: ImportResult[] = [];
    let repeating = 0;
    // A repeating row becomes a weekly / every-two-weeks series; the daily job keeps 8 weeks listed.
    const linkSeries = async (eventId: string, repeat: "weekly" | "biweekly", timeZone: string, title: string) => {
      const { data: ev } = await service.from("events").select("event_series_id").eq("id", eventId).maybeSingle();
      if (ev?.event_series_id) return;
      const { data: series, error } = await service
        .from("event_series")
        .insert({
          host_user_id: authData.user!.id,
          recurrence_kind: repeat,
          timezone: timeZone,
          auto_extend: true,
          metadata: { title, source: "import" },
        })
        .select("id")
        .single();
      if (error || !series?.id) return;
      await service.from("events").update({ event_series_id: series.id, series_position: 1 }).eq("id", eventId);
      repeating += 1;
    };
    for (const p of parsed) {
      const title = p.row?.title ?? String(p.source?.title ?? "");
      if (!p.row) {
        results.push({ index: p.index, title, status: "invalid", error: p.errors.join(", ") });
        continue;
      }
      const updateId = typeof p.source?.update_id === "string" ? p.source.update_id : "";
      if (updateId) {
        // Flyer for an event that's already on ConXion: set the cover, create nothing.
        const { data: target } = await service.from("events").select("id,host_user_id,cover_url,event_series_id").eq("id", updateId).maybeSingle();
        if (!target || target.host_user_id !== authData.user.id) {
          results.push({ index: p.index, title, status: "error", error: "not your event" });
        } else if (!p.row.coverUrl) {
          results.push({ index: p.index, title, status: "duplicate", eventId: updateId, error: "flyer couldn't be downloaded" });
        } else {
          const patch = { cover_url: p.row.coverUrl, cover_status: "approved", cover_reviewed_by: authData.user.id, cover_reviewed_at: new Date().toISOString() };
          await service.from("events").update(patch).eq("id", updateId);
          if (target.event_series_id) {
            // Future dates of the same weekly series without a cover get it too.
            await service
              .from("events")
              .update(patch)
              .eq("event_series_id", target.event_series_id)
              .is("cover_url", null)
              .gte("starts_at", new Date().toISOString());
          }
          results.push({ index: p.index, title, status: "updated", eventId: updateId });
        }
        continue;
      }
      const key = `${p.row.title.toLowerCase()}|${p.row.startsAt}`;
      const existing = existingKeys.get(key);
      if (existing) {
        // Re-importing refreshes the organizer on events this admin imported earlier.
        const mine = existing.host === authData.user.id;
        const warn = mine ? await markCurated(service, existing.id, existing.host, p.row.organizerName) : null;
        if (mine && p.row.coverUrl) {
          // Re-importing with a flyer refreshes the cover.
          await service
            .from("events")
            .update({ cover_url: p.row.coverUrl, cover_status: "approved", cover_reviewed_by: authData.user.id, cover_reviewed_at: new Date().toISOString() })
            .eq("id", existing.id);
        }
        if (mine && p.row.repeat) await linkSeries(existing.id, p.row.repeat, p.row.timeZone, p.row.title);
        results.push({ index: p.index, title, status: "duplicate", eventId: existing.id, error: warn ?? undefined });
        continue;
      }
      const { data, error } = await rpcClient.rpc("create_event", {
        p_title: p.row.title,
        p_description: p.row.description,
        p_event_type: p.row.eventType,
        p_visibility: "public",
        p_event_access_type: "public",
        p_chat_mode: "broadcast",
        p_city: p.row.city,
        p_country: p.row.country,
        p_venue_name: p.row.venueName,
        p_venue_address: p.row.venueAddress || null,
        p_starts_at: p.row.startsAt,
        p_ends_at: p.row.endsAt,
        p_capacity: null,
        p_cover_url: p.row.coverUrl,
        p_links: p.row.link ? [{ label: "Original post", url: p.row.link, type: "link" }] : [],
        p_status: "published",
        p_styles: p.row.styles,
        p_show_guest_list: true,
        p_guests_can_invite: true,
        p_approve_messages: false,
      });
      if (error) {
        results.push({ index: p.index, title, status: "error", error: error.message ?? "create_event failed" });
        continue;
      }
      const eventId = typeof data === "string" ? data : undefined;
      if (eventId) existingKeys.set(key, { id: eventId, host: authData.user.id });
      const curatedWarning = eventId ? await markCurated(service, eventId, authData.user.id, p.row.organizerName) : null;
      if (eventId && p.row.coverUrl) {
        // Admin-curated: no need to send the cover through photo review.
        await service
          .from("events")
          .update({ cover_status: "approved", cover_reviewed_by: authData.user.id, cover_reviewed_at: new Date().toISOString() })
          .eq("id", eventId);
      }
      if (eventId) {
        try {
          await service.rpc("cx_ensure_event_thread", { p_event_id: eventId, p_actor: authData.user.id, p_requester: null });
        } catch {
          // Best effort only.
        }
      }
      if (eventId && p.row.repeat) await linkSeries(eventId, p.row.repeat, p.row.timeZone, p.row.title);
      results.push({ index: p.index, title, status: "created", eventId, error: curatedWarning ?? undefined });
    }

    let repeatDatesAdded = 0;
    if (repeating > 0) {
      const { data } = await service.rpc("cx_extend_weekly_series", { p_weeks_ahead: 8 });
      repeatDatesAdded = Number(data ?? 0);
    }

    return NextResponse.json({
      ok: true,
      created: results.filter((r) => r.status === "created").length,
      repeating,
      repeatDatesAdded,
      results,
    });
  } catch (e: unknown) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "Server error" }, { status: 500 });
  }
}
