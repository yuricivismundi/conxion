import { NextResponse } from "next/server";
import { csrfError, validateCsrfOrigin } from "@/lib/security/csrf";
import { buildRateLimitKey, consumeRateLimit } from "@/lib/security/rate-limit";
import { getSupabaseServiceClient } from "@/lib/supabase/service-role";
import { getBearerToken, getSupabaseUserClient } from "@/lib/supabase/user-server-client";

export const runtime = "nodejs";

/** APNs device tokens are 64 hex characters today; allow some room for longer ones. */
const TOKEN_PATTERN = /^[A-Fa-f0-9]{32,200}$/;

function jsonError(error: string, status: number) {
  return NextResponse.json({ ok: false, error }, { status });
}

function readToken(body: Record<string, unknown>) {
  const token = typeof body.token === "string" ? body.token.trim() : "";
  return TOKEN_PATTERN.test(token) ? token.toLowerCase() : null;
}

/**
 * The iPhone app registers its push token for the signed-in member: { token, platform: "ios", appVersion? }.
 * The same phone signing in as someone else moves the token to the new account.
 */
export async function POST(req: Request) {
  if (!validateCsrfOrigin(req)) return csrfError();
  try {
    const accessToken = getBearerToken(req);
    if (!accessToken) return jsonError("Please sign in again.", 401);
    const authRes = await getSupabaseUserClient(accessToken).auth.getUser(accessToken);
    const userId = authRes.data.user?.id;
    if (authRes.error || !userId) return jsonError("Please sign in again.", 401);

    const limit = consumeRateLimit({ key: buildRateLimitKey(req, "push-devices", userId), limit: 20, windowMs: 60 * 60 * 1000 });
    if (!limit.ok) return jsonError("Too many requests.", 429);

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const token = readToken(body);
    if (!token) return jsonError("Invalid device token.", 400);
    const platform = body.platform === "android" ? "android" : "ios";
    const appVersion = typeof body.appVersion === "string" ? body.appVersion.slice(0, 40) : null;

    const service = getSupabaseServiceClient();
    const { error } = await service.from("push_devices").upsert(
      { user_id: userId, token, platform, app_version: appVersion, updated_at: new Date().toISOString() } as never,
      { onConflict: "token" }
    );
    if (error) throw new Error(error.message);
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[push-devices] register failed", err);
    return jsonError("Could not turn on notifications.", 500);
  }
}

/**
 * Stop pushes to this phone: { token }. Used when someone signs out, so no sign-in is needed
 * (only the phone itself knows its token).
 */
export async function DELETE(req: Request) {
  if (!validateCsrfOrigin(req)) return csrfError();
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const token = readToken(body);
    if (!token) return jsonError("Invalid device token.", 400);
    const service = getSupabaseServiceClient();
    const { error } = await service.from("push_devices").delete().eq("token", token);
    if (error) throw new Error(error.message);
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[push-devices] remove failed", err);
    return jsonError("Could not turn off notifications.", 500);
  }
}
