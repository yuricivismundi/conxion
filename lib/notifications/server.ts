import type { SupabaseServiceClient } from "@/lib/supabase/service-role";

/**
 * Adds a bell notification (server only, service role). Best effort: never throws, never notifies
 * someone about their own action. The database trigger from 2027-01-02_push_notifications.sql turns
 * it into a push on the iPhone app when the member has the app.
 */
export async function createNotificationBestEffort(
  service: SupabaseServiceClient,
  params: {
    userId: string;
    actorId: string;
    kind: string;
    title: string;
    body: string;
    linkUrl: string;
    metadata?: Record<string, unknown>;
  }
) {
  if (!params.userId || params.userId === params.actorId) return;
  try {
    const { error } = await service.from("notifications").insert({
      user_id: params.userId,
      actor_id: params.actorId,
      kind: params.kind,
      title: params.title,
      body: params.body,
      link_url: params.linkUrl,
      metadata: params.metadata ?? {},
      is_read: false,
    } as never);
    if (error) console.warn("[notifications] insert failed", params.kind, error.message);
  } catch (err) {
    console.warn("[notifications] insert failed", params.kind, err);
  }
}

export async function displayNameOf(service: SupabaseServiceClient, userId: string) {
  try {
    const { data } = await service.from("profiles").select("display_name").eq("user_id", userId).maybeSingle();
    const name = (data as { display_name?: string | null } | null)?.display_name?.trim();
    return name || "Someone";
  } catch {
    return "Someone";
  }
}
