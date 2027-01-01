import type { SupabaseServiceClient } from "@/lib/supabase/service-role";
import { readApnsConfig, sendApnsAlert, type ApnsAlert, type ApnsEnvironment } from "@/lib/push/apns";
import { PUSH_THREAD_TYPES, messageAlert, notificationAlert, threadToken, type PushThreadRow } from "@/lib/push/compose";

/**
 * Sends push notifications to the phones of ConXion members (iPhone app). Server only, service role.
 * Called by /api/push/dispatch (database triggers on new chat messages and notifications) and by the
 * event join route. Does nothing until APNs keys are set and someone has the app.
 */

type DeviceRow = { id: string; user_id: string; token: string; platform: string; apns_env: string | null };

export type PushOutcome = { sent: number; failed: number; removed: number; skipped?: string };

export async function pushToUsers(service: SupabaseServiceClient, userIds: string[], alert: ApnsAlert): Promise<PushOutcome> {
  const ids = Array.from(new Set(userIds.filter(Boolean)));
  if (!ids.length) return { sent: 0, failed: 0, removed: 0, skipped: "no_recipients" };
  const config = readApnsConfig();
  if (!config) return { sent: 0, failed: 0, removed: 0, skipped: "apns_not_configured" };

  const devicesRes = await service.from("push_devices")
    .select("id,user_id,token,platform,apns_env")
    .in("user_id", ids)
    .eq("platform", "ios")
    .limit(50);
  if (devicesRes.error) throw new Error(devicesRes.error.message);
  const devices = (devicesRes.data ?? []) as DeviceRow[];
  if (!devices.length) return { sent: 0, failed: 0, removed: 0, skipped: "no_devices" };

  let sent = 0;
  let failed = 0;
  const deadIds: string[] = [];
  const envUpdates: Array<{ id: string; env: ApnsEnvironment }> = [];

  await Promise.all(
    devices.map(async (device) => {
      const preferred: ApnsEnvironment = device.apns_env === "sandbox" ? "sandbox" : "production";
      const res = await sendApnsAlert(config, device.token, alert, preferred);
      if (res.ok) {
        sent += 1;
        if (res.environment !== device.apns_env) envUpdates.push({ id: device.id, env: res.environment });
        return;
      }
      failed += 1;
      if (res.removeToken) deadIds.push(device.id);
      else console.warn("[push] apns rejected", res.status, res.reason);
    })
  );

  if (deadIds.length) await service.from("push_devices").delete().in("id", deadIds);
  const now = new Date().toISOString();
  await Promise.all(
    envUpdates.map((u) => service.from("push_devices").update({ apns_env: u.env, last_sent_at: now } as never).eq("id", u.id))
  );
  return { sent, failed, removed: deadIds.length };
}

/** A new chat message: push to the other people in a one-to-one chat (not muted, not archived). */
export async function dispatchMessagePush(service: SupabaseServiceClient, messageId: string): Promise<PushOutcome> {
  const msgRes = await service.from("thread_messages")
    .select("id,thread_id,sender_id,body,message_type,created_at")
    .eq("id", messageId)
    .maybeSingle();
  if (msgRes.error) throw new Error(msgRes.error.message);
  const message = msgRes.data as
    | { id: string; thread_id: string; sender_id: string; body: string | null; message_type: string | null; created_at: string }
    | null;
  if (!message) return { sent: 0, failed: 0, removed: 0, skipped: "message_not_found" };
  if (message.message_type && message.message_type !== "text") return { sent: 0, failed: 0, removed: 0, skipped: "not_text" };
  // A retried trigger call for an old message must not buzz phones.
  if (Date.now() - Date.parse(message.created_at) > 10 * 60 * 1000) return { sent: 0, failed: 0, removed: 0, skipped: "too_old" };

  const [threadRes, participantsRes, senderRes] = await Promise.all([
    service.from("threads").select("id,thread_type,connection_id,trip_id").eq("id", message.thread_id).maybeSingle(),
    service.from("thread_participants").select("user_id,muted_until,archived_at").eq("thread_id", message.thread_id),
    service.from("profiles").select("display_name").eq("user_id", message.sender_id).maybeSingle(),
  ]);
  const thread = threadRes.data as PushThreadRow | null;
  if (!thread || !PUSH_THREAD_TYPES.has(thread.thread_type ?? "")) return { sent: 0, failed: 0, removed: 0, skipped: "thread_type" };

  const now = Date.now();
  let recipients = ((participantsRes.data ?? []) as Array<{ user_id: string; muted_until: string | null; archived_at: string | null }>)
    .filter((p) => p.user_id && p.user_id !== message.sender_id)
    .filter((p) => !p.archived_at)
    .filter((p) => !p.muted_until || Date.parse(p.muted_until) <= now)
    .map((p) => p.user_id);
  if (!recipients.length) return { sent: 0, failed: 0, removed: 0, skipped: "no_recipients" };

  // A request that also made a bell notification for this chat (booking, hosting, ...) pushes once.
  const token = threadToken(thread);
  if (token) {
    const recentRes = await service.from("notifications")
      .select("user_id,link_url")
      .in("user_id", recipients)
      .gte("created_at", new Date(now - 20_000).toISOString())
      .limit(50);
    const covered = new Set(
      ((recentRes.data ?? []) as Array<{ user_id: string; link_url: string | null }>)
        .filter((n) => {
          try {
            return decodeURIComponent(n.link_url ?? "").includes(token);
          } catch {
            return false;
          }
        })
        .map((n) => n.user_id)
    );
    recipients = recipients.filter((id) => !covered.has(id));
    if (!recipients.length) return { sent: 0, failed: 0, removed: 0, skipped: "covered_by_notification" };
  }

  const senderName = (senderRes.data as { display_name?: string | null } | null)?.display_name ?? null;
  return pushToUsers(service, recipients, messageAlert({ senderName, body: message.body ?? "", thread }));
}

/** A new bell notification (booking, connection, hosting, trip, reference, ...): push its title and text. */
export async function dispatchNotificationPush(service: SupabaseServiceClient, notificationId: string): Promise<PushOutcome> {
  const res = await service.from("notifications")
    .select("id,user_id,title,body,link_url,created_at,is_read")
    .eq("id", notificationId)
    .maybeSingle();
  if (res.error) throw new Error(res.error.message);
  const row = res.data as
    | { id: string; user_id: string; title: string | null; body: string | null; link_url: string | null; created_at: string; is_read: boolean }
    | null;
  if (!row) return { sent: 0, failed: 0, removed: 0, skipped: "notification_not_found" };
  if (row.is_read) return { sent: 0, failed: 0, removed: 0, skipped: "already_read" };
  if (Date.now() - Date.parse(row.created_at) > 10 * 60 * 1000) return { sent: 0, failed: 0, removed: 0, skipped: "too_old" };
  return pushToUsers(service, [row.user_id], notificationAlert({ id: row.id, title: row.title, body: row.body, linkUrl: row.link_url }));
}

/** Someone asked to join a request-only event: tell the host. Best effort, never throws. */
export async function pushEventJoinRequest(service: SupabaseServiceClient, params: { eventId: string; requesterId: string }) {
  try {
    const [eventRes, requesterRes] = await Promise.all([
      service.from("events").select("id,title,host_user_id").eq("id", params.eventId).maybeSingle(),
      service.from("profiles").select("display_name").eq("user_id", params.requesterId).maybeSingle(),
    ]);
    const event = eventRes.data as { id: string; title: string | null; host_user_id: string | null } | null;
    if (!event?.host_user_id || event.host_user_id === params.requesterId) return;
    const name = (requesterRes.data as { display_name?: string | null } | null)?.display_name?.trim() || "Someone";
    await pushToUsers(service, [event.host_user_id], {
      title: "New request to join",
      body: `${name} wants to join ${event.title?.trim() || "your event"}`,
      url: `/events/${event.id}/inbox`,
      collapseId: `e:${event.id}:${params.requesterId}`,
    });
  } catch (err) {
    console.warn("[push] event join request push failed", err);
  }
}
