import { NextResponse } from "next/server";
import { getSupabaseServiceClient } from "@/lib/supabase/service-role";
import { getBearerToken, getSupabaseUserClient } from "@/lib/supabase/user-server-client";

export const runtime = "nodejs";

type RouteParams = { params: Promise<{ id: string }> };

/** Host stops a repeating event: no new dates get added. Dates already listed stay (cancel them one by one). */
export async function POST(req: Request, { params }: RouteParams) {
  const { id } = await params;
  const token = getBearerToken(req);
  if (!token) return NextResponse.json({ ok: false, error: "Sign in first." }, { status: 401 });
  const { data: authData } = await getSupabaseUserClient(token).auth.getUser(token);
  const userId = authData.user?.id;
  if (!userId) return NextResponse.json({ ok: false, error: "Sign in first." }, { status: 401 });

  const service = getSupabaseServiceClient();
  const { data: event } = await service.from("events").select("id,host_user_id,event_series_id").eq("id", id).maybeSingle();
  const row = event as { host_user_id?: string | null; event_series_id?: string | null } | null;
  if (!row) return NextResponse.json({ ok: false, error: "Event not found." }, { status: 404 });
  const { data: adminRow } = await service.from("admins").select("user_id").eq("user_id", userId).maybeSingle();
  if (row.host_user_id !== userId && !adminRow) return NextResponse.json({ ok: false, error: "Only the host can do this." }, { status: 403 });
  if (!row.event_series_id) return NextResponse.json({ ok: false, error: "This event doesn't repeat." }, { status: 400 });

  const { error } = await service
    .from("event_series")
    .update({ auto_extend: false, ends_on: new Date().toISOString().slice(0, 10) } as never)
    .eq("id", row.event_series_id);
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
