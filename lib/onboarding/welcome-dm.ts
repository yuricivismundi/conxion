// Personal welcome message from the founder's own account, sent once when a member finishes
// onboarding. It lands in their Messages as a normal chat, so a reply goes straight to the founder.
// Set WELCOME_SENDER_USER_ID (the founder's user id, per environment) to enable it.

import { insertNotificationCompat } from "@/lib/admin/communication";
import { getSupabaseServiceClient } from "@/lib/supabase/service-role";

type Rpc = {
  rpc: (fn: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { message?: string } | null }>;
};

export function buildWelcomeMessage(firstName: string) {
  const hi = firstName ? `Hey ${firstName}!` : "Hey!";
  return [
    `${hi} I'm Yuri, I built ConXion. Welcome 🙌`,
    "",
    "It's an early version, so if anything feels confusing or broken, just reply here. I read every message myself.",
    "",
    "Quick question: what would make ConXion really useful for you?",
  ].join("\n");
}

export async function sendFounderWelcomeMessage(recipientUserId: string) {
  const senderId = (process.env.WELCOME_SENDER_USER_ID ?? "").trim();
  if (!senderId || senderId === recipientUserId) return { ok: false as const, skipped: "no sender configured" };

  const service = getSupabaseServiceClient();

  // Once per member: remember it in their auth metadata.
  const { data: userRes } = await service.auth.admin.getUserById(recipientUserId);
  const meta = (userRes?.user?.user_metadata ?? {}) as Record<string, unknown>;
  if (meta.welcome_dm_sent_at) return { ok: false as const, skipped: "already sent" };

  const { data: profile } = await (service as unknown as {
    from: (t: string) => { select: (c: string) => { eq: (k: string, v: string) => { maybeSingle: () => Promise<{ data: { display_name?: string | null } | null }> } } };
  })
    .from("profiles")
    .select("display_name")
    .eq("user_id", recipientUserId)
    .maybeSingle();
  const firstName = (profile?.display_name ?? "").trim().split(/\s+/)[0] ?? "";
  const body = buildWelcomeMessage(firstName);

  const rpc = service as unknown as Rpc;
  const thread = await rpc.rpc("cx_ensure_pair_thread", { p_user_a: senderId, p_user_b: recipientUserId, p_actor: senderId });
  const threadId = typeof thread.data === "string" ? thread.data : "";
  if (thread.error || !threadId) return { ok: false as const, error: thread.error?.message ?? "Could not open thread." };

  const sent = await rpc.rpc("cx_emit_thread_event", {
    p_thread_id: threadId,
    p_sender_id: senderId,
    p_body: body,
    p_message_type: "text",
    p_context_tag: "regular_chat",
    p_status_tag: "active",
    p_metadata: { welcome_message: true },
  });
  if (sent.error) return { ok: false as const, error: sent.error.message ?? "Could not send message." };

  // Open the chat for the member so it shows under Active and they can reply right away,
  // without spending one of their monthly chat activations.
  const now = new Date();
  const monthLater = new Date(now);
  monthLater.setMonth(monthLater.getMonth() + 1);
  await (service as unknown as {
    from: (t: string) => {
      update: (v: Record<string, unknown>) => { eq: (k: string, v: string) => { eq: (k: string, v: string) => Promise<unknown> } };
    };
  })
    .from("thread_participants")
    .update({
      messaging_state: "active",
      archived_at: null,
      activated_at: now.toISOString(),
      activation_cycle_start: now.toISOString(),
      activation_cycle_end: monthLater.toISOString(),
      state_changed_at: now.toISOString(),
    })
    .eq("thread_id", threadId)
    .eq("user_id", recipientUserId);

  const threadToken = `direct:${threadId}`;
  await insertNotificationCompat({
    serviceClient: service,
    userId: recipientUserId,
    actorId: senderId,
    kind: "welcome_message",
    title: "A message from Yuri, ConXion's founder",
    body: "Welcome to ConXion! Tap to read and reply.",
    linkUrl: `/messages?thread=${encodeURIComponent(threadToken)}`,
    metadata: { thread_id: threadId, thread_token: threadToken, welcome_message: true },
  }).catch(() => null);

  await service.auth.admin.updateUserById(recipientUserId, {
    user_metadata: { ...meta, welcome_dm_sent_at: new Date().toISOString() },
  });
  return { ok: true as const, threadId };
}
