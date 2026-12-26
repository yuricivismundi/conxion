// In-app notification + email for teaching info requests ("Request info" on a Dance Page):
// the teacher hears about a new request, the student hears when the teacher shares info.
// Before this, a new request only appeared in Messages, with no bell and no email.

import { insertNotificationCompat } from "@/lib/admin/communication";
import { absoluteAppUrl, renderBrandedEmail } from "@/lib/email/branding";
import { loadUserSummary, shouldSkipRecipient } from "@/lib/email/app-events";
import { isResendConfigured, sendResendEmail } from "@/lib/email/resend";
import { getSupabaseServiceClient } from "@/lib/supabase/service-role";

type InquiryNotifyKind = "request" | "info_shared";

// Same idea as booking emails: the free email plan is shared with login codes, so cap these.
const INQUIRY_EMAIL_DAILY_BUDGET = Number(process.env.INQUIRY_EMAIL_DAILY_BUDGET ?? 40);
const INQUIRY_EMAILS_PER_RECIPIENT_DAILY = Number(process.env.INQUIRY_EMAILS_PER_RECIPIENT_DAILY ?? 10);

function firstName(name: string) {
  return (name || "").trim().split(/\s+/)[0] || "there";
}

async function emailAllowed(recipientId: string) {
  const service = getSupabaseServiceClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const log = (service as any).from("email_send_log");
  const dayStart = `${new Date().toISOString().slice(0, 10)}T00:00:00Z`;
  const [all, mine] = await Promise.all([
    log.select("id", { count: "exact", head: true }).like("kind", "inquiry_%").gte("created_at", dayStart),
    log.select("id", { count: "exact", head: true }).like("kind", "inquiry_%").eq("recipient_id", recipientId).gte("created_at", dayStart),
  ]);
  if (all.error || mine.error) return true;
  return (all.count ?? 0) < INQUIRY_EMAIL_DAILY_BUDGET && (mine.count ?? 0) < INQUIRY_EMAILS_PER_RECIPIENT_DAILY;
}

export async function notifyServiceInquiry(params: {
  kind: InquiryNotifyKind;
  inquiryId: string;
  threadId: string | null;
  recipientId: string;
  actorId: string;
  kindLabel: string; // e.g. "Private classes"
  detail?: string | null; // the student's note, or the teacher's intro note
}) {
  const service = getSupabaseServiceClient();
  const actor = await loadUserSummary(params.actorId);
  const actorName = actor?.displayName || "A dancer";
  const threadPath = params.threadId ? `/messages?thread=${encodeURIComponent(`direct:${params.threadId}`)}` : "/messages";

  const isRequest = params.kind === "request";
  const notifTitle = isRequest ? "New info request" : `${actorName} shared info`;
  const notifBody = isRequest
    ? `${actorName} asked about ${params.kindLabel.toLowerCase()}.`
    : `${actorName} answered your ${params.kindLabel.toLowerCase()} request. You can chat now.`;

  try {
    await insertNotificationCompat({
      serviceClient: service,
      userId: params.recipientId,
      actorId: params.actorId,
      kind: isRequest ? "service_inquiry_request" : "service_inquiry_info_shared",
      title: notifTitle,
      body: notifBody,
      linkUrl: threadPath,
      metadata: { serviceInquiryId: params.inquiryId },
    });
  } catch {
    /* best-effort */
  }

  if (!isResendConfigured()) return;
  if (!(await emailAllowed(params.recipientId))) return;
  const recipient = await loadUserSummary(params.recipientId);
  if (!recipient?.email || shouldSkipRecipient(recipient.email)) return;

  const detailLines = [`What: ${params.kindLabel}`, ...(params.detail ? [`Message: ${params.detail}`] : [])];
  const rendered = renderBrandedEmail({
    recipientName: firstName(recipient.displayName),
    eyebrow: isRequest ? "New info request" : "Info shared",
    title: isRequest ? `${actorName} wants to know more` : `${actorName} answered you`,
    intro: isRequest
      ? `${actorName} sent you a request about ${params.kindLabel.toLowerCase()} from your Dance Page.`
      : `${actorName} shared their info about ${params.kindLabel.toLowerCase()}. Open the chat to see it and reply.`,
    detailLines,
    ctaLabel: isRequest ? "Answer the request" : "Open the chat",
    ctaUrl: absoluteAppUrl(threadPath),
    footerNote: "You get this email because you use info requests on ConXion.",
    titleSizePx: 30,
  });
  const sent = await sendResendEmail({
    to: recipient.email,
    subject: isRequest ? `New info request from ${actorName}` : `${actorName} answered your request`,
    html: rendered.html,
    text: rendered.text,
    idempotencyKey: `inquiry-${params.kind}-${params.inquiryId}-${params.recipientId}`,
  }).catch(() => null);
  if (sent?.ok) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await (service as any)
      .from("email_send_log")
      .insert({ kind: `inquiry_${params.kind}`, recipient_id: params.recipientId })
      .then(
        () => null,
        () => null
      );
  }
}

export function notifyServiceInquiryBestEffort(params: Parameters<typeof notifyServiceInquiry>[0]) {
  return notifyServiceInquiry(params).catch((error) => {
    console.error("[service-inquiry-notify] failed", error);
  });
}
