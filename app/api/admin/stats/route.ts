// Admin: the few numbers that say whether ConXion is working, this week vs last week.
import { NextResponse } from "next/server";
import { getSupabaseServiceClient } from "@/lib/supabase/service-role";
import { getBearerToken, getSupabaseUserClient } from "@/lib/supabase/user-server-client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DAY = 24 * 60 * 60 * 1000;

type CountQuery = {
  select: (cols: string, opts: { count: "exact"; head: true }) => CountFilter;
};
type CountFilter = PromiseLike<{ count: number | null; error: { message?: string } | null }> & {
  gte: (col: string, v: string) => CountFilter;
  lt: (col: string, v: string) => CountFilter;
  eq: (col: string, v: unknown) => CountFilter;
  in: (col: string, v: unknown[]) => CountFilter;
};

export async function GET(req: Request) {
  try {
    const token = getBearerToken(req);
    if (!token) return NextResponse.json({ ok: false, error: "Missing auth token." }, { status: 401 });
    const userClient = getSupabaseUserClient(token);
    const { data: authData } = await userClient.auth.getUser(token);
    if (!authData.user) return NextResponse.json({ ok: false, error: "Not signed in." }, { status: 401 });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const service = getSupabaseServiceClient() as any;
    const { data: adminRow } = await service.from("admins").select("user_id").eq("user_id", authData.user.id).maybeSingle();
    if (!adminRow) return NextResponse.json({ ok: false, error: "Not authorized." }, { status: 403 });

    const now = Date.now();
    const weekAgo = new Date(now - 7 * DAY).toISOString();
    const twoWeeksAgo = new Date(now - 14 * DAY).toISOString();
    const nowIso = new Date(now).toISOString();

    const table = (name: string) => service.from(name) as CountQuery;
    const count = async (build: () => CountFilter) => {
      const { count: c, error } = await build();
      return error ? null : c ?? 0;
    };
    // [this week, last week] for a table's created_at, with an optional extra filter
    const weekPair = async (name: string, extra?: (q: CountFilter) => CountFilter) => {
      const base = () => table(name).select("*", { count: "exact", head: true });
      const withExtra = (q: CountFilter) => (extra ? extra(q) : q);
      const [thisWeek, lastWeek] = await Promise.all([
        count(() => withExtra(base().gte("created_at", weekAgo))),
        count(() => withExtra(base().gte("created_at", twoWeeksAgo).lt("created_at", weekAgo))),
      ]);
      return { thisWeek, lastWeek };
    };

    const [members, newMembers, messages, eventResponses, connectionRequests, bookingRequests, infoRequests, dancePages, upcomingEvents] =
      await Promise.all([
        count(() => table("profiles").select("*", { count: "exact", head: true })),
        weekPair("profiles"),
        weekPair("thread_messages", (q) => q.eq("message_type", "text")),
        weekPair("event_members", (q) => q.in("status", ["going", "interested"])),
        weekPair("connections"),
        weekPair("teacher_session_bookings"),
        weekPair("service_inquiries"),
        count(() => table("teacher_profiles").select("*", { count: "exact", head: true }).eq("teacher_profile_enabled", true).eq("is_public", true)),
        count(() => table("events").select("*", { count: "exact", head: true }).eq("status", "published").gte("starts_at", nowIso)),
      ]);

    // Members who signed in this week (auth users; fine for the first few thousand members)
    let activeThisWeek = 0;
    let activeLastWeek = 0;
    for (let page = 1; page <= 5; page += 1) {
      const { data, error } = await service.auth.admin.listUsers({ page, perPage: 1000 });
      if (error) break;
      const users = (data?.users ?? []) as Array<{ last_sign_in_at?: string | null }>;
      for (const u of users) {
        const t = u.last_sign_in_at ? Date.parse(u.last_sign_in_at) : 0;
        if (t >= now - 7 * DAY) activeThisWeek += 1;
        else if (t >= now - 14 * DAY) activeLastWeek += 1;
      }
      if (users.length < 1000) break;
    }

    const { data: recent } = await service
      .from("profiles")
      .select("user_id,display_name,city,country,avatar_path,created_at")
      .order("created_at", { ascending: false })
      .limit(15);

    const { data: lastListed } = await service
      .from("events")
      .select("starts_at")
      .eq("status", "published")
      .order("starts_at", { ascending: false })
      .limit(1);

    return NextResponse.json({
      ok: true,
      generatedAt: nowIso,
      members,
      dancePages,
      upcomingEvents,
      eventsListedUntil: lastListed?.[0]?.starts_at ?? null,
      week: {
        newMembers,
        signedIn: { thisWeek: activeThisWeek, lastWeek: activeLastWeek },
        messages,
        eventResponses,
        connectionRequests,
        bookingRequests,
        infoRequests,
      },
      recentMembers: (recent ?? []).map((r: Record<string, unknown>) => ({
        userId: r.user_id,
        name: r.display_name,
        place: [r.city, r.country].filter(Boolean).join(", "),
        hasPhoto: Boolean(r.avatar_path),
        joinedAt: r.created_at,
      })),
    });
  } catch (e: unknown) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "Server error" }, { status: 500 });
  }
}
