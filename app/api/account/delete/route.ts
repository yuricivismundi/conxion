import { NextResponse } from "next/server";
import { cleanModerationReason, deleteMemberAccount } from "@/lib/moderation/members";
import { csrfError, validateCsrfOrigin } from "@/lib/security/csrf";
import { getSupabaseServiceClient } from "@/lib/supabase/service-role";
import { getBearerToken, getSupabaseUserClient } from "@/lib/supabase/user-server-client";

export const runtime = "nodejs";

function jsonError(error: string, status: number, code?: string) {
  return NextResponse.json({ ok: false, error, ...(code ? { code } : {}) }, { status });
}

/**
 * A member deletes their own account for good: { confirm: "DELETE", reason? }.
 * Apple requires in-app account deletion for apps that let people sign up.
 */
export async function POST(req: Request) {
  if (!validateCsrfOrigin(req)) return csrfError();
  try {
    const token = getBearerToken(req);
    if (!token) return jsonError("Please sign in again.", 401);

    const service = getSupabaseServiceClient();
    const authRes = await getSupabaseUserClient(token).auth.getUser(token);
    const userId = authRes.data.user?.id;
    if (authRes.error || !userId) return jsonError("Please sign in again.", 401);

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    if (body.confirm !== "DELETE") return jsonError("Type DELETE to confirm.", 400);

    const result = await deleteMemberAccount(service, {
      actorId: userId,
      targetUserId: userId,
      reason: cleanModerationReason(body.reason),
      source: "self",
    });
    return result.ok ? NextResponse.json({ ok: true }) : jsonError(result.error, result.status, result.code);
  } catch (err) {
    console.error("[account-delete] failed", err);
    return jsonError("Something went wrong. Please try again.", 500);
  }
}
