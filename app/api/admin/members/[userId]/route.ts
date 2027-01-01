import { NextResponse } from "next/server";
import {
  MEMBER_MODERATION_ACTIONS,
  type MemberModerationAction,
  cleanModerationReason,
  deleteMemberAccount,
  isAppAdmin,
  suspendMember,
  unsuspendMember,
} from "@/lib/moderation/members";
import { csrfError, validateCsrfOrigin } from "@/lib/security/csrf";
import { getSupabaseServiceClient } from "@/lib/supabase/service-role";
import { getBearerToken, getSupabaseUserClient } from "@/lib/supabase/user-server-client";

export const runtime = "nodejs";

type RouteParams = { params: Promise<{ userId: string }> };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function jsonError(error: string, status: number, code?: string) {
  return NextResponse.json({ ok: false, error, ...(code ? { code } : {}) }, { status });
}

/**
 * Admin member moderation: { action: "suspend" | "unsuspend" | "delete", reason?, confirm? }.
 * Delete needs confirm: "DELETE" and cannot be undone.
 */
export async function POST(req: Request, { params }: RouteParams) {
  if (!validateCsrfOrigin(req)) return csrfError();
  try {
    const token = getBearerToken(req);
    if (!token) return jsonError("Missing auth token.", 401);

    const service = getSupabaseServiceClient();
    const authRes = await getSupabaseUserClient(token).auth.getUser(token);
    const actorId = authRes.data.user?.id;
    if (authRes.error || !actorId) return jsonError("Invalid auth token.", 401);
    if (!(await isAppAdmin(service, actorId))) return jsonError("Admin access required.", 403);

    const { userId } = await params;
    const targetUserId = (userId ?? "").trim();
    if (!UUID_RE.test(targetUserId)) return jsonError("Member id is invalid.", 400);

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const action = body.action as MemberModerationAction;
    if (!MEMBER_MODERATION_ACTIONS.includes(action)) return jsonError("Unknown action.", 400);
    const reason = cleanModerationReason(body.reason);

    if (action === "suspend") {
      if (!reason) return jsonError("Add a reason for the suspension.", 400);
      const result = await suspendMember(service, { actorId, targetUserId, reason });
      return result.ok ? NextResponse.json(result) : jsonError(result.error, result.status, result.code);
    }

    if (action === "unsuspend") {
      const result = await unsuspendMember(service, { actorId, targetUserId, reason });
      return result.ok ? NextResponse.json(result) : jsonError(result.error, result.status, result.code);
    }

    if (body.confirm !== "DELETE") return jsonError('Type DELETE to confirm.', 400);
    if (actorId === targetUserId) return jsonError("Delete your own account from Account settings.", 400);
    const result = await deleteMemberAccount(service, { actorId, targetUserId, reason, source: "admin" });
    return result.ok ? NextResponse.json(result) : jsonError(result.error, result.status, result.code);
  } catch (err) {
    console.error("[admin-members] action failed", err);
    return jsonError("Something went wrong. Please try again.", 500);
  }
}
