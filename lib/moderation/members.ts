import { isProPlanActive, readProBillingMetadata } from "@/lib/billing/account-state";
import { getStripeClient } from "@/lib/billing/stripe";
import type { SupabaseServiceClient } from "@/lib/supabase/service-role";

/**
 * Member moderation on the server (service role only).
 *
 * Suspend: reversible. The member can't sign in (login banned), their profile is hidden from everyone
 * but admins (profiles RLS, see scripts/sql/2027-01-01_member_suspension_and_deletion.sql) and the
 * events they host are hidden. Unsuspend restores all of it.
 *
 * Delete: permanent. Cancels an active Plus subscription, removes every row that belongs to the member
 * (admin_delete_member_data), their uploaded files, and finally their login. Used by admins and by the
 * member themselves (Account settings → Delete account, required for the App Store).
 */

export const MEMBER_MODERATION_ACTIONS = ["suspend", "unsuspend", "delete"] as const;
export type MemberModerationAction = (typeof MEMBER_MODERATION_ACTIONS)[number];

/** Events hidden because their host was suspended carry this reason, so unsuspend unhides only those. */
export const HOST_SUSPENDED_EVENT_REASON = "host_suspended";

/** Supabase has no "forever" ban; 100 years is the usual stand-in. */
const SUSPENSION_BAN_DURATION = "876000h";

const STORAGE_PREFIXES = (userId: string) => [userId, `profiles/${userId}`];
const STORAGE_MAX_DEPTH = 4;

export type ModerationResult<T = Record<string, unknown>> =
  | ({ ok: true } & T)
  | { ok: false; status: number; error: string; code?: string };

type LooseError = { message?: string; code?: string } | null;
type LooseResult<T = unknown> = { data: T | null; error: LooseError };
// The generated client has no table types here, so table access goes through this loose shape.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type LooseQuery = any;
type LooseClient = {
  from: (table: string) => LooseQuery;
  rpc: (fn: string, args?: Record<string, unknown>) => Promise<LooseResult>;
};

function loose(service: SupabaseServiceClient) {
  return service as unknown as LooseClient;
}

export function cleanModerationReason(value: unknown) {
  return typeof value === "string" ? value.trim().slice(0, 500) : "";
}

function isMissingSuspensionColumn(error: LooseError) {
  const message = (error?.message ?? "").toLowerCase();
  return message.includes("suspended_at") || message.includes("suspended_reason") || message.includes("suspended_by");
}

const SQL_MISSING: ModerationResult = {
  ok: false,
  status: 500,
  code: "sql_missing",
  error: "Member suspension isn't set up yet. Run scripts/sql/2027-01-01_member_suspension_and_deletion.sql in Supabase.",
};

export async function isAppAdmin(service: SupabaseServiceClient, userId: string) {
  const res = (await loose(service).from("admins").select("user_id").eq("user_id", userId).maybeSingle()) as LooseResult;
  return Boolean(res.data);
}

async function logMemberModeration(
  service: SupabaseServiceClient,
  params: { actorId: string; targetUserId: string; action: string; reason?: string; metadata?: Record<string, unknown> }
) {
  const res = (await loose(service)
    .from("moderation_logs")
    .insert({
      actor_id: params.actorId,
      target_user_id: params.targetUserId,
      action: params.action,
      reason: params.reason || null,
      metadata: params.metadata ?? {},
    })) as LooseResult;
  if (res.error) console.warn("[member-moderation] log failed", params.action, res.error.message);
}

async function setLoginBan(service: SupabaseServiceClient, userId: string, banned: boolean) {
  const res = await service.auth.admin.updateUserById(userId, {
    ban_duration: banned ? SUSPENSION_BAN_DURATION : "none",
  });
  return res.error ? res.error.message || "Could not update the member's login." : null;
}

export async function suspendMember(
  service: SupabaseServiceClient,
  params: { actorId: string; targetUserId: string; reason: string }
): Promise<ModerationResult<{ hiddenEvents: number }>> {
  const { actorId, targetUserId, reason } = params;
  if (actorId === targetUserId) return { ok: false, status: 400, error: "You can't suspend your own account." };
  if (await isAppAdmin(service, targetUserId)) {
    return { ok: false, status: 400, error: "Admins can't be suspended. Remove their admin role first." };
  }

  const banError = await setLoginBan(service, targetUserId, true);
  if (banError) return { ok: false, status: 500, error: banError };

  const profileRes = (await loose(service)
    .from("profiles")
    .update({ suspended_at: new Date().toISOString(), suspended_reason: reason || null, suspended_by: actorId })
    .eq("user_id", targetUserId)) as LooseResult;
  if (profileRes.error) {
    await setLoginBan(service, targetUserId, false);
    if (isMissingSuspensionColumn(profileRes.error)) return SQL_MISSING as ModerationResult<{ hiddenEvents: number }>;
    return { ok: false, status: 500, error: profileRes.error.message || "Could not suspend the profile." };
  }

  const eventsRes = (await loose(service)
    .from("events")
    .update({ hidden_by_admin: true, hidden_reason: HOST_SUSPENDED_EVENT_REASON })
    .eq("host_user_id", targetUserId)
    .eq("hidden_by_admin", false)
    .select("id")) as LooseResult<Array<{ id: string }>>;
  if (eventsRes.error) console.warn("[member-moderation] hiding events failed", eventsRes.error.message);
  const hiddenEvents = eventsRes.data?.length ?? 0;

  await logMemberModeration(service, {
    actorId,
    targetUserId,
    action: "member_suspend",
    reason,
    metadata: { hidden_events: hiddenEvents },
  });
  return { ok: true, hiddenEvents };
}

export async function unsuspendMember(
  service: SupabaseServiceClient,
  params: { actorId: string; targetUserId: string; reason: string }
): Promise<ModerationResult<{ restoredEvents: number }>> {
  const { actorId, targetUserId, reason } = params;

  const profileRes = (await loose(service)
    .from("profiles")
    .update({ suspended_at: null, suspended_reason: null, suspended_by: null })
    .eq("user_id", targetUserId)) as LooseResult;
  if (profileRes.error) {
    if (isMissingSuspensionColumn(profileRes.error)) return SQL_MISSING as ModerationResult<{ restoredEvents: number }>;
    return { ok: false, status: 500, error: profileRes.error.message || "Could not restore the profile." };
  }

  const banError = await setLoginBan(service, targetUserId, false);
  if (banError) return { ok: false, status: 500, error: banError };

  const eventsRes = (await loose(service)
    .from("events")
    .update({ hidden_by_admin: false, hidden_reason: null })
    .eq("host_user_id", targetUserId)
    .eq("hidden_reason", HOST_SUSPENDED_EVENT_REASON)
    .select("id")) as LooseResult<Array<{ id: string }>>;
  if (eventsRes.error) console.warn("[member-moderation] restoring events failed", eventsRes.error.message);
  const restoredEvents = eventsRes.data?.length ?? 0;

  await logMemberModeration(service, {
    actorId,
    targetUserId,
    action: "member_unsuspend",
    reason,
    metadata: { restored_events: restoredEvents },
  });
  return { ok: true, restoredEvents };
}

async function listStorageFiles(service: SupabaseServiceClient, bucket: string, prefix: string, depth = 0): Promise<string[]> {
  if (depth > STORAGE_MAX_DEPTH) return [];
  const files: string[] = [];
  for (let offset = 0; offset < 10_000; offset += 1000) {
    const res = await service.storage.from(bucket).list(prefix, { limit: 1000, offset });
    if (res.error || !res.data?.length) break;
    for (const entry of res.data) {
      const path = `${prefix}/${entry.name}`;
      // Folders come back without an id.
      if (entry.id) files.push(path);
      else files.push(...(await listStorageFiles(service, bucket, path, depth + 1)));
    }
    if (res.data.length < 1000) break;
  }
  return files;
}

async function removeMemberFiles(service: SupabaseServiceClient, userId: string) {
  const bucketsRes = await service.storage.listBuckets();
  if (bucketsRes.error) {
    console.warn("[member-moderation] listing buckets failed", bucketsRes.error.message);
    return 0;
  }
  let removed = 0;
  for (const bucket of bucketsRes.data ?? []) {
    for (const prefix of STORAGE_PREFIXES(userId)) {
      const files = await listStorageFiles(service, bucket.name, prefix);
      for (let i = 0; i < files.length; i += 100) {
        const chunk = files.slice(i, i + 100);
        const res = await service.storage.from(bucket.name).remove(chunk);
        if (res.error) console.warn("[member-moderation] removing files failed", bucket.name, res.error.message);
        else removed += chunk.length;
      }
    }
  }
  return removed;
}

async function cancelActiveSubscription(userMetadata: unknown) {
  const billing = readProBillingMetadata(userMetadata);
  if (!billing.subscriptionId || !isProPlanActive(billing.status)) return null;
  try {
    await getStripeClient().subscriptions.cancel(billing.subscriptionId);
    return null;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    // Already cancelled or gone at Stripe: nothing left to charge.
    if (/no such subscription|canceled/i.test(message)) return null;
    return message;
  }
}

export async function deleteMemberAccount(
  service: SupabaseServiceClient,
  params: { actorId: string; targetUserId: string; reason: string; source: "admin" | "self" }
): Promise<ModerationResult<{ removedFiles: number }>> {
  const { actorId, targetUserId, reason, source } = params;

  const userRes = await service.auth.admin.getUserById(targetUserId);
  if (userRes.error || !userRes.data.user) {
    return { ok: false, status: 404, error: "This account no longer exists." };
  }
  if (await isAppAdmin(service, targetUserId)) {
    return {
      ok: false,
      status: 400,
      error:
        source === "self"
          ? "Admin accounts can't be deleted from the app. Ask another admin to remove your admin role first."
          : "Admin accounts can't be deleted. Remove their admin role first.",
    };
  }

  const billingError = await cancelActiveSubscription(userRes.data.user.user_metadata);
  if (billingError) {
    console.error("[member-moderation] cancelling Plus failed", billingError);
    return {
      ok: false,
      status: 502,
      error: "We couldn't cancel the Plus subscription, so nothing was deleted. Please try again in a minute.",
    };
  }

  // Stop any sign-in while the data is being removed (a suspended member is already banned).
  const bannedUntil = userRes.data.user.banned_until;
  const alreadyBanned = Boolean(bannedUntil && new Date(bannedUntil).getTime() > Date.now());
  const banError = alreadyBanned ? null : await setLoginBan(service, targetUserId, true);
  if (banError) console.warn("[member-moderation] ban before delete failed", banError);

  const dataRes = await loose(service).rpc("admin_delete_member_data", { p_user_id: targetUserId });
  if (dataRes.error) {
    if (!alreadyBanned && !banError) await setLoginBan(service, targetUserId, false);
    const message = dataRes.error.message ?? "";
    console.error("[member-moderation] delete data failed", message);
    if (/admin_delete_member_data|could not find the function/i.test(message) && !/member_delete_blocked/.test(message)) {
      return SQL_MISSING as ModerationResult<{ removedFiles: number }>;
    }
    return { ok: false, status: 500, error: "Deleting the account failed, nothing was deleted. Please try again or contact support." };
  }

  const removedFiles = await removeMemberFiles(service, targetUserId);

  const authDelete = await service.auth.admin.deleteUser(targetUserId);
  const loginDeleted = !authDelete.error;
  if (authDelete.error) console.error("[member-moderation] deleting login failed", authDelete.error.message);

  await logMemberModeration(service, {
    actorId,
    targetUserId,
    action: source === "self" ? "member_self_delete" : "member_delete",
    reason,
    metadata: { removed_files: removedFiles, login_deleted: loginDeleted, data: (dataRes.data ?? {}) as Record<string, unknown> },
  });

  if (!loginDeleted) {
    return {
      ok: false,
      status: 500,
      error: "The profile and data were deleted, but the login could not be removed. It stays blocked; try again to finish.",
    };
  }
  return { ok: true, removedFiles };
}
