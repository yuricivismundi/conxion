import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { dispatchMessagePush, dispatchNotificationPush } from "@/lib/push/send";
import { getSupabaseServiceClient } from "@/lib/supabase/service-role";

export const runtime = "nodejs";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function secretMatches(given: string, expected: string) {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Called by the database (pg_net, scripts/sql/2027-01-02_push_notifications.sql) right after a chat
 * message or a bell notification is saved: { kind: "message" | "notification", id }.
 * Header x-push-secret must equal PUSH_DISPATCH_SECRET. The row is read again here, so the call only
 * says which row to look at.
 */
export async function POST(req: Request) {
  const expected = process.env.PUSH_DISPATCH_SECRET?.trim() ?? "";
  const given = req.headers.get("x-push-secret")?.trim() ?? "";
  if (!expected || !given || !secretMatches(given, expected)) {
    return NextResponse.json({ ok: false, error: "Forbidden" }, { status: 403 });
  }

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const kind = body.kind;
  const id = typeof body.id === "string" ? body.id : "";
  if ((kind !== "message" && kind !== "notification") || !UUID_PATTERN.test(id)) {
    return NextResponse.json({ ok: false, error: "Bad request" }, { status: 400 });
  }

  try {
    const service = getSupabaseServiceClient();
    const outcome = kind === "message" ? await dispatchMessagePush(service, id) : await dispatchNotificationPush(service, id);
    return NextResponse.json({ ok: true, ...outcome });
  } catch (err) {
    console.error("[push-dispatch] failed", kind, err);
    return NextResponse.json({ ok: false, error: "Push failed" }, { status: 500 });
  }
}
