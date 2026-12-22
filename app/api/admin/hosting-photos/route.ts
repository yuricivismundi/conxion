import { NextResponse } from "next/server";
import { getSupabaseServiceClient } from "@/lib/supabase/service-role";
import { getBearerToken, getSupabaseUserClient } from "@/lib/supabase/user-server-client";

export const runtime = "nodejs";

async function requireAdmin(req: Request) {
  const token = getBearerToken(req);
  if (!token) return null;
  const { data } = await getSupabaseUserClient(token).auth.getUser(token);
  if (!data.user) return null;
  const service = getSupabaseServiceClient();
  const { data: adminRow } = await service.from("admins").select("user_id").eq("user_id", data.user.id).maybeSingle();
  return adminRow ? service : null;
}

/** Pending hosting photos, oldest first. */
export async function GET(req: Request) {
  const service = await requireAdmin(req);
  if (!service) return NextResponse.json({ ok: false, error: "Not authorized." }, { status: 403 });
  const { data, error } = await service
    .from("profiles")
    .select("user_id,display_name,username,city,country,hosting_photo_url,hosting_notes,updated_at")
    .eq("hosting_photo_status" as never, "pending")
    .order("updated_at", { ascending: true })
    .limit(100);
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true, items: data ?? [] });
}

/**
 * { userId, action } — photos show right away; this is after-the-fact review.
 * approve: keep it · reject: remove the photo (still listed) · delist: remove the photo AND take them out of Hosts.
 */
export async function POST(req: Request) {
  const service = await requireAdmin(req);
  if (!service) return NextResponse.json({ ok: false, error: "Not authorized." }, { status: 403 });
  const body = (await req.json().catch(() => null)) as { userId?: unknown; action?: unknown } | null;
  const userId = typeof body?.userId === "string" ? body.userId : "";
  const action = body?.action === "approve" || body?.action === "reject" || body?.action === "delist" ? body.action : null;
  if (!userId || !action) return NextResponse.json({ ok: false, error: "userId and action are required." }, { status: 400 });
  const patch =
    action === "approve"
      ? { hosting_photo_status: "approved" }
      : action === "reject"
        ? { hosting_photo_url: null, hosting_photo_status: null }
        : { hosting_photo_url: null, hosting_photo_status: null, can_host: false, hosting_status: "inactive" };
  const { error } = await service.from("profiles").update(patch as never).eq("user_id", userId);
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
