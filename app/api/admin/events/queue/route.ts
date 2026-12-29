import { NextResponse } from "next/server";
import { QUEUE_SQL_HINT } from "@/lib/events/collector/scheduled";
import { findCollectorCity } from "@/lib/events/collector/sources";
import { getSupabaseServiceClient } from "@/lib/supabase/service-role";
import { getBearerToken, getSupabaseUserClient } from "@/lib/supabase/user-server-client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function requireAdmin(req: Request) {
  const token = getBearerToken(req);
  if (!token) return { error: NextResponse.json({ ok: false, error: "Missing auth token." }, { status: 401 }) };
  const { data } = await getSupabaseUserClient(token).auth.getUser(token);
  if (!data.user) return { error: NextResponse.json({ ok: false, error: "Invalid auth token." }, { status: 401 }) };
  const service = getSupabaseServiceClient();
  const { data: adminRow } = await service.from("admins").select("user_id").eq("user_id", data.user.id).maybeSingle();
  if (!adminRow) return { error: NextResponse.json({ ok: false, error: "Not authorized." }, { status: 403 }) };
  return { service, userId: data.user.id };
}

/** Next date on or after today for a weekly/biweekly social found some time ago. */
function rollForward(date: string, repeat: string | null, today: string) {
  if (!repeat || date >= today) return date;
  const step = repeat === "biweekly" ? 14 : 7;
  const d = new Date(`${date}T12:00:00Z`);
  while (d.toISOString().slice(0, 10) < today) d.setUTCDate(d.getUTCDate() + step);
  return d.toISOString().slice(0, 10);
}

/** Admin: events the weekly job found that wait for review, plus when each city was last read. */
export async function GET(req: Request) {
  const auth = await requireAdmin(req);
  if ("error" in auth) return auth.error;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = auth.service as any;
  const today = new Date().toISOString().slice(0, 10);
  const [{ data, error }, runs] = await Promise.all([
    db.from("event_collector_queue").select("id,city_key,city,event_date,title,payload,found_at").eq("status", "pending").order("event_date").limit(2000),
    db.from("event_collector_runs").select("city_key,last_started_at,last_finished_at,last_found,last_new,last_error"),
  ]);
  if (error) return NextResponse.json({ ok: false, error: QUEUE_SQL_HINT }, { status: 503 });
  const items = ((data ?? []) as Array<{ id: string; city_key: string; city: string; event_date: string; title: string; payload: Record<string, unknown>; found_at: string }>)
    .map((q) => {
      const repeat = typeof q.payload?.repeat === "string" ? (q.payload.repeat as string) : null;
      const date = rollForward(q.event_date, repeat, today);
      return {
        id: q.id,
        cityKey: q.city_key,
        cityLabel: findCollectorCity(q.city_key)?.city ?? q.city_key,
        title: q.title,
        date,
        row: { ...q.payload, date },
      };
    })
    .filter((q) => q.date >= today);
  return NextResponse.json({ ok: true, items, runs: runs.data ?? [] });
}

/** Admin: { imported: [ids], skipped: [ids] } after reviewing. */
export async function POST(req: Request) {
  const auth = await requireAdmin(req);
  if ("error" in auth) return auth.error;
  const body = (await req.json().catch(() => null)) as { imported?: unknown; skipped?: unknown } | null;
  const ids = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && /^[0-9a-f-]{36}$/i.test(x)).slice(0, 500) : []);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = auth.service as any;
  const decided = { decided_at: new Date().toISOString(), decided_by: auth.userId };
  for (const [status, list] of [
    ["imported", ids(body?.imported)],
    ["skipped", ids(body?.skipped)],
  ] as const) {
    if (list.length === 0) continue;
    const { error } = await db.from("event_collector_queue").update({ status, ...decided }).in("id", list).eq("status", "pending");
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
