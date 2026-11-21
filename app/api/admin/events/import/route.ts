import { NextResponse } from "next/server";
import { normalizeImportRow, type ImportEventInput } from "@/lib/events/bulk-import";
import { getSupabaseServiceClient } from "@/lib/supabase/service-role";
import { getBearerToken, getSupabaseUserClient } from "@/lib/supabase/user-server-client";

// Admin-only: create up to 100 public events in one go. Events are hosted by the admin
// account (via the regular create_event RPC), deduplicated on title + start time.

type ImportResult = { index: number; title: string; status: "created" | "duplicate" | "invalid" | "error"; eventId?: string; error?: string };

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
    const existingKeys = new Set<string>();
    if (starts.length > 0) {
      const { data: existing } = await service.from("events").select("title,starts_at").in("starts_at", starts);
      for (const e of (existing ?? []) as Array<{ title: string; starts_at: string }>) {
        existingKeys.add(`${e.title.trim().toLowerCase()}|${new Date(e.starts_at).toISOString()}`);
      }
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rpcClient = userClient as any;
    const results: ImportResult[] = [];
    for (const p of parsed) {
      const title = p.row?.title ?? String(p.source?.title ?? "");
      if (!p.row) {
        results.push({ index: p.index, title, status: "invalid", error: p.errors.join(", ") });
        continue;
      }
      const key = `${p.row.title.toLowerCase()}|${p.row.startsAt}`;
      if (existingKeys.has(key)) {
        results.push({ index: p.index, title, status: "duplicate" });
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
      existingKeys.add(key);
      const eventId = typeof data === "string" ? data : undefined;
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
      results.push({ index: p.index, title, status: "created", eventId });
    }

    return NextResponse.json({
      ok: true,
      created: results.filter((r) => r.status === "created").length,
      results,
    });
  } catch (e: unknown) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "Server error" }, { status: 500 });
  }
}
