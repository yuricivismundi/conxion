import { sendResendEmail } from "@/lib/email/resend";
import { absolutePublicAppUrl } from "@/lib/public-app-url";

/**
 * Emails the moderators as soon as a member reports someone or something, so reports are handled
 * within 24 hours (App Store guideline 1.2). Goes to MODERATION_ALERT_EMAIL, or BETA_FEEDBACK_EMAIL
 * when that isn't set. Best effort: a failed email never fails the report itself.
 */
export async function alertModeratorsOfReport(params: {
  kind: "member" | "message" | "event" | "reference";
  reason: string;
  note?: string | null;
  reportId?: string | null;
  subjectLabel?: string | null;
}) {
  const to = (process.env.MODERATION_ALERT_EMAIL || process.env.BETA_FEEDBACK_EMAIL || "").trim();
  if (!to) return;
  const adminUrl = absolutePublicAppUrl("/admin/space");
  const lines = [
    `New ${params.kind} report on ConXion.`,
    `Reason: ${params.reason}`,
    params.subjectLabel ? `About: ${params.subjectLabel}` : null,
    params.note ? `Note: ${params.note.slice(0, 500)}` : null,
    params.reportId ? `Report id: ${params.reportId}` : null,
    "",
    "Please review it within 24 hours (App Store rule): Admin → Moderation.",
    adminUrl,
  ].filter((line): line is string => line !== null);
  const text = lines.join("\n");
  const html = `<pre style="font-family:system-ui,sans-serif;white-space:pre-wrap">${text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")}</pre>`;
  await sendResendEmail({ to, subject: `[ConXion report] ${params.kind}: ${params.reason}`.slice(0, 120), text, html }).catch(
    (err: unknown) => console.warn("[report-alert] email failed", err instanceof Error ? err.message : err)
  );
}
