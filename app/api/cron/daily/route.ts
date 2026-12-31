// Daily job (Vercel cron, 06:00 UTC ≈ 08:00 Tallinn):
// 1. Touches the database so the free Supabase project never pauses.
// 2. Day-2 photo reminder: one email to members who signed up 2–3 days ago without a photo.
// 3. Mondays: "This week in <city>" email listing that city's public events for the next 7 days.
// 4. Mondays: tells admins how many collected events wait for review (see /api/cron/collect).
// Also tops up repeating (weekly) socials. Emails and the top-up only run when the request carries the CRON_SECRET (Vercel adds it automatically once
// the CRON_SECRET env var is set). Members can opt out via the link in every email.

import { NextResponse } from "next/server";
import { sendAppEmail } from "@/lib/email/app-events";
import { EMAIL_OPT_OUT_KEY, unsubscribePath } from "@/lib/email/unsubscribe";
import { isEventDiscoverable } from "@/lib/events/access";
import { expireEndedQueueItems, pendingReviewCounts } from "@/lib/events/collector/scheduled";
import { mapEventRows } from "@/lib/events/model";
import { isPlaceholderAvatarUrl } from "@/lib/profile/photo-nudge";
import { getSupabaseServiceClient } from "@/lib/supabase/service-role";
import { sendTeacherBookingRemindersForTomorrow } from "@/lib/teacher-bookings/notify";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const TZ = "Europe/Tallinn";
const SEND_GAP_MS = 600; // stay under Resend's ~2 requests/second
const MAX_EMAILS_PER_RUN = 80; // keeps the run inside the time limit

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// Filled only in test mode (?user=...) so you can see why someone was skipped.
let debugLog: string[] | null = null;
const debug = (line: string) => {
  if (debugLog) debugLog.push(line);
};

type Service = ReturnType<typeof getSupabaseServiceClient>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = (service: Service) => service as any;

async function userMeta(service: Service, userId: string) {
  const { data } = await service.auth.admin.getUserById(userId);
  return data?.user ? ((data.user.user_metadata ?? {}) as Record<string, unknown>) : null;
}

async function setUserMeta(service: Service, userId: string, meta: Record<string, unknown>, patch: Record<string, unknown>) {
  await service.auth.admin.updateUserById(userId, { user_metadata: { ...meta, ...patch } });
}

async function photoReminders(service: Service, budget: { left: number }, onlyUser: string | null) {
  const now = Date.now();
  const from = new Date(now - 72 * 3600 * 1000).toISOString();
  const to = new Date(now - 48 * 3600 * 1000).toISOString();
  const { data, error } = await db(service)
    .from("profiles")
    .select("user_id,avatar_path,avatar_url,created_at")
    .gte("created_at", from)
    .lt("created_at", to)
    .is("avatar_path", null)
    .limit(200);
  if (error) debug(`photo: query error: ${error.message}`);
  const all = (data ?? []) as Array<{ user_id: string; avatar_url: string | null }>;
  const rows = all.filter((r) => !onlyUser || r.user_id === onlyUser);
  debug(`photo: ${all.length} member(s) without photo signed up ${from} – ${to}; test user ${rows.length ? "is" : "is NOT"} among them`);
  let sent = 0;
  for (const row of rows) {
    if (budget.left <= 0) break;
    if ((row.avatar_url ?? "").trim() && !isPlaceholderAvatarUrl(row.avatar_url)) {
      debug(`photo: skipped ${row.user_id}: has avatar_url`);
      continue;
    }
    const meta = await userMeta(service, row.user_id);
    if (!meta || meta.photo_reminder_sent_at || meta[EMAIL_OPT_OUT_KEY]) {
      debug(`photo: skipped ${row.user_id}: ${!meta ? "no auth user" : meta[EMAIL_OPT_OUT_KEY] ? "unsubscribed" : "already reminded"}`);
      continue;
    }
    const res = await sendAppEmail({
      kind: "photo_reminder",
      recipientUserId: row.user_id,
      unsubscribePath: unsubscribePath(row.user_id),
      idempotencySeed: "once",
    });
    if (!res.ok) debug(`photo: email to ${row.user_id} not sent: ${"error" in res ? res.error : "unknown"}`);
    if (res.ok) {
      sent += 1;
      budget.left -= 1;
      await setUserMeta(service, row.user_id, meta, { photo_reminder_sent_at: new Date().toISOString() });
      await sleep(SEND_GAP_MS);
    }
  }
  return sent;
}

function eventLine(e: { startsAt: string; title: string; venueName: string | null }) {
  const day = new Date(e.startsAt).toLocaleDateString("en-GB", { timeZone: TZ, weekday: "short", day: "numeric", month: "short" }).replace(",", "");
  const time = new Date(e.startsAt).toLocaleTimeString("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
  const venue = (e.venueName ?? "").trim();
  const showVenue = venue && !e.title.toLowerCase().includes(venue.toLowerCase());
  return `${day} · ${time} — ${e.title}${showVenue ? ` · ${venue}` : ""}`;
}

async function weeklyDigest(service: Service, budget: { left: number }, onlyUser: string | null) {
  const now = new Date();
  const until = new Date(now.getTime() + 7 * 24 * 3600 * 1000);
  const { data: rows } = await db(service)
    .from("events")
    .select("*")
    .eq("status", "published")
    .gte("ends_at", now.toISOString())
    .lte("starts_at", until.toISOString())
    .order("starts_at", { ascending: true })
    .limit(500);
  const byCity = new Map<string, { city: string; lines: string[] }>();
  for (const e of mapEventRows((rows ?? []) as unknown[])) {
    if (!isEventDiscoverable(e.accessType) || e.hiddenByAdmin || !e.city) continue;
    const key = e.city.trim().toLowerCase();
    const entry = byCity.get(key) ?? { city: e.city.trim(), lines: [] };
    entry.lines.push(eventLine(e));
    byCity.set(key, entry);
  }
  debug(`digest: events in next 7 days by city: ${[...byCity.values()].map((c) => `${c.city}=${c.lines.length}`).join(", ") || "none"}`);
  if (byCity.size === 0) return 0;

  const weekSeed = now.toISOString().slice(0, 10);
  let sent = 0;
  for (const [key, entry] of byCity) {
    const { data: members } = await db(service).from("profiles").select("user_id,city").ilike("city", key).limit(1000);
    if (onlyUser) debug(`digest: ${entry.city}: test user is ${((members ?? []) as Array<{ user_id: string }>).some((r) => r.user_id === onlyUser) ? "" : "NOT "}a member of this city`);
    const lines = entry.lines.length > 8 ? [...entry.lines.slice(0, 8), `…and ${entry.lines.length - 8} more`] : entry.lines;
    for (const m of ((members ?? []) as Array<{ user_id: string }>).filter((r) => !onlyUser || r.user_id === onlyUser)) {
      if (budget.left <= 0) return sent;
      const meta = await userMeta(service, m.user_id);
      if (!meta || meta[EMAIL_OPT_OUT_KEY] || meta.digest_last_sent_on === weekSeed) {
        debug(`digest: skipped ${m.user_id}: ${!meta ? "no auth user" : meta[EMAIL_OPT_OUT_KEY] ? "unsubscribed" : "already sent this week"}`);
        continue;
      }
      const res = await sendAppEmail({
        kind: "weekly_digest",
        recipientUserId: m.user_id,
        digestCity: entry.city,
        digestLines: lines,
        unsubscribePath: unsubscribePath(m.user_id),
        idempotencySeed: weekSeed,
      });
      if (!res.ok) debug(`digest: email to ${m.user_id} not sent: ${"error" in res ? res.error : "unknown"}`);
      if (res.ok) {
        sent += 1;
        budget.left -= 1;
        await setUserMeta(service, m.user_id, meta, { digest_last_sent_on: weekSeed });
        await sleep(SEND_GAP_MS);
      }
    }
  }
  return sent;
}

/** Mondays: one email to each admin when the weekly collector left events to review. */
async function eventsReviewEmail(service: Service) {
  const counts = await pendingReviewCounts(service);
  if (!counts) return "review list not set up";
  const total = counts.reduce((s, c) => s + c.count, 0);
  if (total === 0) return "nothing to review";
  const { data: admins } = await db(service).from("admins").select("user_id").limit(10);
  const lines = counts.map((c) => `${c.city}: ${c.count} new`);
  const weekSeed = new Date().toISOString().slice(0, 10);
  let sent = 0;
  for (const a of (admins ?? []) as Array<{ user_id: string }>) {
    const res = await sendAppEmail({ kind: "events_review", recipientUserId: a.user_id, digestLines: lines, unreadCount: total, idempotencySeed: weekSeed });
    if (res.ok) sent += 1;
    await sleep(SEND_GAP_MS);
  }
  return `${total} to review, ${sent} admin email(s) sent`;
}

export async function GET(req: Request) {
  const service = getSupabaseServiceClient();
  const started = Date.now();
  const url0 = () => new URL(req.url);
  const ping = await db(service).from("profiles").select("user_id", { head: true, count: "exact" }).limit(1);
  const result: Record<string, unknown> = { database: ping.error ? `error: ${ping.error.message}` : "ok" };

  const secret = process.env.CRON_SECRET;
  const authorized = Boolean(secret) && req.headers.get("authorization") === `Bearer ${secret}`;
  if (!authorized) {
    result.emails = secret ? "skipped (not authorized)" : "skipped (CRON_SECRET not set)";
    return NextResponse.json(result);
  }

  // Keep repeating socials listed 8 weeks ahead (before the digest, so it includes them).
  try {
    const extended = await (service as unknown as {
      rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message?: string } | null }>;
    }).rpc("cx_extend_weekly_series", { p_weeks_ahead: 8 });
    result.repeatingEvents = extended.error ? `error: ${extended.error.message}` : `${Number(extended.data ?? 0)} dates added`;
  } catch (e) {
    result.repeatingEvents = `error: ${e instanceof Error ? e.message : String(e)}`;
  }

  // Teachers' weekly hours: keep open slots listed 8 weeks ahead.
  try {
    const slots = await (service as unknown as {
      rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message?: string } | null }>;
    }).rpc("cx_extend_teacher_weekly_hours", { p_weeks_ahead: 8 });
    result.teacherSlots = slots.error ? `error: ${slots.error.message}` : `${Number(slots.data ?? 0)} slots added`;
  } catch (e) {
    result.teacherSlots = `error: ${e instanceof Error ? e.message : String(e)}`;
  }

  // Private classes tomorrow: remind teacher and student (in-app + email).
  if (!url0().searchParams.get("user")) {
    try {
      result.bookingReminders = await sendTeacherBookingRemindersForTomorrow();
    } catch (e) {
      result.bookingReminders = `error: ${e instanceof Error ? e.message : String(e)}`;
    }
  }

  const budget = { left: MAX_EMAILS_PER_RUN };
  const url = new URL(req.url);
  const forceDigest = url.searchParams.get("digest") === "1";
  // Testing: ?user=<user id> limits everything to that one member (and ?digest=1 runs the digest any day).
  const onlyUser = url.searchParams.get("user");
  debugLog = onlyUser ? [] : null;
  if (onlyUser) {
    const { data: p } = await db(service).from("profiles").select("city,avatar_path,created_at").eq("user_id", onlyUser).maybeSingle();
    debug(`test user profile: ${p ? `city=${JSON.stringify(p.city)}, photo=${p.avatar_path ? "yes" : "no"}, created=${p.created_at}` : "NOT FOUND"}`);
  }
  const isMondayInTallinn = new Date().toLocaleDateString("en-GB", { timeZone: TZ, weekday: "long" }) === "Monday";
  try {
    result.photoReminders = await photoReminders(service, budget, onlyUser);
    result.weeklyDigest = isMondayInTallinn || forceDigest ? await weeklyDigest(service, budget, onlyUser) : "not Monday";
    // Collector queue housekeeping first, so Monday's review email counts only events that can still be imported.
    if (!onlyUser) result.queueExpired = await expireEndedQueueItems(service);
    if ((isMondayInTallinn || forceDigest) && !onlyUser) result.eventsReview = await eventsReviewEmail(service);
  } catch (e) {
    result.error = e instanceof Error ? e.message : String(e);
  }
  result.ms = Date.now() - started;
  if (debugLog) result.debug = debugLog;
  return NextResponse.json(result);
}
