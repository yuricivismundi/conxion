import { NextResponse } from "next/server";
import { getSupabaseServiceClient } from "@/lib/supabase/service-role";
import { getBearerToken, getSupabaseUserClient } from "@/lib/supabase/user-server-client";

export const runtime = "nodejs";

const MAX_BYTES = 8 * 1024 * 1024;

/**
 * Admin only. Downloads a flyer image found by the collector, so the importer (in the browser) can turn it
 * into a ConXion cover and store our own copy. Browsers can't read other sites' images directly (CORS).
 */
export async function GET(req: Request) {
  const token = getBearerToken(req);
  if (!token) return NextResponse.json({ ok: false, error: "Missing auth token." }, { status: 401 });
  const { data } = await getSupabaseUserClient(token).auth.getUser(token);
  if (!data.user) return NextResponse.json({ ok: false, error: "Invalid auth token." }, { status: 401 });
  const service = getSupabaseServiceClient();
  const { data: adminRow } = await service.from("admins").select("user_id").eq("user_id", data.user.id).maybeSingle();
  if (!adminRow) return NextResponse.json({ ok: false, error: "Not authorized." }, { status: 403 });

  const raw = new URL(req.url).searchParams.get("url") ?? "";
  let target: URL;
  try {
    target = new URL(raw);
  } catch {
    return NextResponse.json({ ok: false, error: "Bad url." }, { status: 400 });
  }
  // Public https hosts only (no localhost / raw IPs).
  if (target.protocol !== "https:" || /^(localhost|\d+\.\d+\.\d+\.\d+|\[.*\])$/i.test(target.hostname) || !target.hostname.includes(".")) {
    return NextResponse.json({ ok: false, error: "Only public https images." }, { status: 400 });
  }

  const res = await fetch(target, {
    headers: { "user-agent": "ConXionEventsBot/1.0 (+https://conxion.social)", accept: "image/*" },
    redirect: "follow",
    signal: AbortSignal.timeout(15_000),
  }).catch(() => null);
  if (!res || !res.ok) return NextResponse.json({ ok: false, error: `Image not available (${res?.status ?? "network"}).` }, { status: 502 });
  const type = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (!/^image\/(jpeg|jpg|png|webp|gif)$/.test(type)) return NextResponse.json({ ok: false, error: "Not an image." }, { status: 415 });
  const declared = Number(res.headers.get("content-length") ?? 0);
  if (declared > MAX_BYTES) return NextResponse.json({ ok: false, error: "Image too large." }, { status: 413 });
  const bytes = await res.arrayBuffer();
  if (bytes.byteLength > MAX_BYTES) return NextResponse.json({ ok: false, error: "Image too large." }, { status: 413 });
  return new NextResponse(bytes, { headers: { "content-type": type, "cache-control": "no-store" } });
}
