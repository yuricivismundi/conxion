// One-click unsubscribe for non-essential emails (weekly digest, reminders).
// Signed links: no login needed, and they can't be forged for another member.
import { createHmac, timingSafeEqual } from "crypto";

export const EMAIL_OPT_OUT_KEY = "email_updates_opt_out";

function secret() {
  return process.env.EMAIL_UNSUBSCRIBE_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || "";
}

export function unsubscribeToken(userId: string) {
  return createHmac("sha256", secret()).update(`unsubscribe:${userId}`).digest("hex").slice(0, 32);
}

export function unsubscribePath(userId: string) {
  return `/api/email/unsubscribe?u=${encodeURIComponent(userId)}&t=${unsubscribeToken(userId)}`;
}

export function verifyUnsubscribeToken(userId: string, token: string) {
  if (!userId || !token || !secret()) return false;
  const expected = Buffer.from(unsubscribeToken(userId));
  const given = Buffer.from(token);
  return expected.length === given.length && timingSafeEqual(expected, given);
}
