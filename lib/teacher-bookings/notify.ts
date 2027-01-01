import { insertNotificationCompat } from "@/lib/admin/communication";
import { absoluteAppUrl, renderBrandedEmail } from "@/lib/email/branding";
import { loadUserSummary, shouldSkipRecipient } from "@/lib/email/app-events";
import { isResendConfigured, sendResendEmail } from "@/lib/email/resend";
import { dancePagePath } from "@/lib/dance-page";
import { buildTeacherBookingCalendarUrl } from "@/lib/teacher-bookings";
import { getSupabaseServiceClient } from "@/lib/supabase/service-role";

/**
 * Booking moments that matter: the teacher hears about a new request, the student hears the answer,
 * either side hears about a cancellation, both get a reminder the day before.
 * Each moment = one in-app notification + one email. Never per chat message.
 */
export type BookingNotifyKind = "request" | "accepted" | "declined" | "cancelled" | "reminder";

type BookingRow = {
  id: string;
  teacher_id: string;
  student_id: string;
  session_date: string;
  session_time: string;
  duration_min: number | null;
  note: string | null;
  status: string | null;
};

function pad2(n: number) {
  return String(n).padStart(2, "0");
}

function timeRange(start: string, durationMin: number | null) {
  const [h, m] = start.split(":").map(Number);
  const s = `${pad2(h)}:${pad2(m)}`;
  if (!durationMin || !Number.isFinite(h) || !Number.isFinite(m)) return s;
  const end = h * 60 + m + durationMin;
  return `${s}–${pad2(Math.floor(end / 60) % 24)}:${pad2(end % 60)}`;
}

function endTime(start: string, durationMin: number | null) {
  const [h, m] = start.split(":").map(Number);
  const end = h * 60 + m + (durationMin ?? 60);
  return `${pad2(Math.floor(end / 60) % 24)}:${pad2(end % 60)}:00`;
}

function longDate(isoDate: string) {
  const [y, mo, d] = isoDate.split("-").map(Number);
  if (!y || !mo || !d) return isoDate;
  return new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" }).format(
    new Date(Date.UTC(y, mo - 1, d, 12))
  );
}

function firstName(name: string) {
  return name.trim().split(/\s+/)[0] || name;
}

async function findThreadPath(teacherId: string, studentId: string) {
  const service = getSupabaseServiceClient();
  const res = await (service as unknown as {
    rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
  }).rpc("cx_ensure_pair_thread", { p_user_a: teacherId, p_user_b: studentId, p_actor: teacherId });
  const threadId = typeof res.data === "string" ? res.data.trim() : "";
  return threadId ? `/messages?thread=${encodeURIComponent(`direct:${threadId}`)}` : "/messages";
}

/**
 * Email budget. On Resend's free plan the whole app shares 100 emails a day, login codes included.
 * Booking emails stop at BOOKING_EMAIL_DAILY_BUDGET a day (in-app notifications keep working),
 * and one teacher gets at most BOOKING_EMAILS_PER_RECIPIENT_DAILY of them a day.
 */
const BOOKING_EMAIL_DAILY_BUDGET = Number(process.env.BOOKING_EMAIL_DAILY_BUDGET ?? 60);
const BOOKING_EMAILS_PER_RECIPIENT_DAILY = Number(process.env.BOOKING_EMAILS_PER_RECIPIENT_DAILY ?? 10);

async function bookingEmailAllowed(recipientId: string) {
  const service = getSupabaseServiceClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const log = (service as any).from("email_send_log");
  const dayStart = `${new Date().toISOString().slice(0, 10)}T00:00:00Z`;
  const [all, mine] = await Promise.all([
    log.select("id", { count: "exact", head: true }).like("kind", "booking_%").gte("created_at", dayStart),
    log.select("id", { count: "exact", head: true }).like("kind", "booking_%").eq("recipient_id", recipientId).gte("created_at", dayStart),
  ]);
  if (all.error || mine.error) return true; // log not set up yet: don't block
  return (all.count ?? 0) < BOOKING_EMAIL_DAILY_BUDGET && (mine.count ?? 0) < BOOKING_EMAILS_PER_RECIPIENT_DAILY;
}

async function logBookingEmail(kind: BookingNotifyKind, recipientId: string) {
  const service = getSupabaseServiceClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await (service as any).from("email_send_log").insert({ kind: `booking_${kind}`, recipient_id: recipientId }).then(
    () => null,
    () => null
  );
}

type Message = {
  recipientId: string;
  actorId: string;
  notifKind: string;
  notifTitle: string;
  notifBody: string;
  eyebrow: string;
  subject: string;
  title: string;
  intro: string;
  details: string[];
  ctaLabel: string;
  ctaPath: string;
  ctaHint?: string;
  ctaHintUrl?: string;
};

async function deliver(message: Message, bookingId: string, kind: BookingNotifyKind) {
  const service = getSupabaseServiceClient();
  try {
    await insertNotificationCompat({
      serviceClient: service,
      userId: message.recipientId,
      actorId: message.actorId,
      kind: message.notifKind,
      title: message.notifTitle,
      body: message.notifBody,
      linkUrl: message.ctaPath,
      metadata: { bookingId },
    });
  } catch {
    /* best-effort */
  }

  if (!isResendConfigured()) return;
  if (!(await bookingEmailAllowed(message.recipientId))) return;
  const recipient = await loadUserSummary(message.recipientId);
  if (!recipient?.email || shouldSkipRecipient(recipient.email)) return;
  const rendered = renderBrandedEmail({
    recipientName: firstName(recipient.displayName),
    eyebrow: message.eyebrow,
    title: message.title,
    intro: message.intro,
    detailLines: message.details,
    ctaLabel: message.ctaLabel,
    ctaUrl: absoluteAppUrl(message.ctaPath),
    ctaHint: message.ctaHint,
    ctaHintUrl: message.ctaHintUrl,
    footerNote: "You get this email because you use private class bookings on ConXion.",
    titleSizePx: 30,
  });
  const sent = await sendResendEmail({
    to: recipient.email,
    subject: message.subject,
    html: rendered.html,
    text: rendered.text,
    idempotencyKey: `booking-${kind}-${bookingId}-${message.recipientId}`,
  }).catch(() => null);
  if (sent?.ok) await logBookingEmail(kind, message.recipientId);
}

export async function notifyTeacherBooking(params: { kind: BookingNotifyKind; bookingId: string; actorUserId?: string | null }) {
  const service = getSupabaseServiceClient();
  const bookingRes = await service
    .from("teacher_session_bookings")
    .select("id,teacher_id,student_id,session_date,session_time,duration_min,note,status")
    .eq("id", params.bookingId)
    .maybeSingle();
  const booking = bookingRes.data as BookingRow | null;
  if (!booking) return;

  // Whoever accepts, declines or cancels has seen this booking: their older notifications about it
  // ("New private class request" …) are marked read, so the bell doesn't keep showing handled requests.
  if (params.actorUserId && params.kind !== "request" && params.kind !== "reminder") {
    const markRead = await (service as unknown as {
      from: (t: string) => {
        update: (v: Record<string, unknown>) => {
          eq: (k: string, v: unknown) => { eq: (k: string, v: unknown) => { contains: (k: string, v: unknown) => Promise<{ error: { message?: string } | null }> } };
        };
      };
    })
      .from("notifications")
      .update({ is_read: true, read_at: new Date().toISOString() })
      .eq("user_id", params.actorUserId)
      .eq("is_read", false)
      .contains("metadata", { bookingId: params.bookingId });
    if (markRead.error) console.warn("[teacher-bookings] marking notifications read failed", markRead.error.message);
  }

  const [teacher, student, teacherProfile, threadPath] = await Promise.all([
    loadUserSummary(booking.teacher_id),
    loadUserSummary(booking.student_id),
    service.from("profiles").select("username").eq("user_id", booking.teacher_id).maybeSingle(),
    findThreadPath(booking.teacher_id, booking.student_id),
  ]);
  const teacherName = teacher?.displayName || "Your teacher";
  const studentName = student?.displayName || "A student";
  const when = `${longDate(booking.session_date)} · ${timeRange(booking.session_time, booking.duration_min)}`;
  const noteLine = booking.note?.trim() ? `Note: “${booking.note.trim()}”` : "";
  const dancePath = dancePagePath({
    username: (teacherProfile.data as { username?: string | null } | null)?.username,
    userId: booking.teacher_id,
  });
  const calendarUrl = buildTeacherBookingCalendarUrl({
    title: `Private class — ${teacherName} × ${studentName}`,
    date: booking.session_date,
    startTime: booking.session_time,
    endTime: endTime(booking.session_time, booking.duration_min),
    details: [booking.note, `Booked on ConXion`].filter(Boolean).join("\n"),
  });

  const messages: Message[] = [];
  const actor = params.actorUserId ?? null;

  if (params.kind === "request") {
    messages.push({
      recipientId: booking.teacher_id,
      actorId: booking.student_id,
      notifKind: "teacher_booking_request",
      notifTitle: "New private class request",
      notifBody: `${studentName} wants a class on ${when}.`,
      eyebrow: "New booking request",
      subject: `${firstName(studentName)} wants a private class · ${longDate(booking.session_date)}`,
      title: `${studentName} wants a private class`,
      intro: "Accept, decline or chat to agree the details. Answering fast gets you more bookings.",
      details: [when, noteLine],
      ctaLabel: "Answer the request",
      ctaPath: threadPath,
    });
  } else if (params.kind === "accepted") {
    messages.push({
      recipientId: booking.student_id,
      actorId: booking.teacher_id,
      notifKind: "teacher_booking_accepted",
      notifTitle: "Class confirmed",
      notifBody: `${teacherName} confirmed your class on ${when}.`,
      eyebrow: "Class confirmed",
      subject: `Confirmed: private class with ${firstName(teacherName)} · ${longDate(booking.session_date)}`,
      title: `${teacherName} confirmed your class`,
      intro: "You're booked. Chat with your teacher if you need to change anything.",
      details: [when],
      ctaLabel: "Open chat",
      ctaPath: threadPath,
      ctaHint: "Add to Google Calendar",
      ctaHintUrl: calendarUrl,
    });
  } else if (params.kind === "declined") {
    messages.push({
      recipientId: booking.student_id,
      actorId: booking.teacher_id,
      notifKind: "teacher_booking_declined",
      notifTitle: "Time not available",
      notifBody: `${teacherName} can't do ${when}. Pick another time.`,
      eyebrow: "Booking update",
      subject: `${firstName(teacherName)} can't make ${longDate(booking.session_date)}`,
      title: `${teacherName} can't make that time`,
      intro: "No worries. Pick another open time on their Dance Page.",
      details: [when],
      ctaLabel: "See other times",
      ctaPath: dancePath,
    });
  } else if (params.kind === "cancelled") {
    const actorIsTeacher = actor === booking.teacher_id;
    const recipientId = actorIsTeacher ? booking.student_id : booking.teacher_id;
    const actorName = actorIsTeacher ? teacherName : studentName;
    messages.push({
      recipientId,
      actorId: actorIsTeacher ? booking.teacher_id : booking.student_id,
      notifKind: "teacher_booking_cancelled",
      notifTitle: "Class cancelled",
      notifBody: `${actorName} cancelled the class on ${when}.`,
      eyebrow: "Booking cancelled",
      subject: `Cancelled: private class · ${longDate(booking.session_date)}`,
      title: `${actorName} cancelled the class`,
      intro: actorIsTeacher ? "Pick another open time on their Dance Page." : "That time is open again for other students.",
      details: [when],
      ctaLabel: actorIsTeacher ? "See other times" : "Open chat",
      ctaPath: actorIsTeacher ? dancePath : threadPath,
    });
  } else if (params.kind === "reminder") {
    for (const side of ["teacher", "student"] as const) {
      const isTeacher = side === "teacher";
      const other = isTeacher ? studentName : teacherName;
      messages.push({
        recipientId: isTeacher ? booking.teacher_id : booking.student_id,
        actorId: isTeacher ? booking.student_id : booking.teacher_id,
        notifKind: "teacher_booking_reminder",
        notifTitle: "Class tomorrow",
        notifBody: `Private class with ${other} · ${when}.`,
        eyebrow: "Reminder",
        subject: `Tomorrow: private class with ${firstName(other)} · ${timeRange(booking.session_time, booking.duration_min)}`,
        title: `Your class with ${other} is tomorrow`,
        intro: "Can't make it? Tell them in the chat as early as you can.",
        details: [when, noteLine],
        ctaLabel: "Open chat",
        ctaPath: threadPath,
        ctaHint: "Add to Google Calendar",
        ctaHintUrl: calendarUrl,
      });
    }
  }

  for (const message of messages) {
    if (actor && message.recipientId === actor) continue;
    await deliver(message, booking.id, params.kind);
  }
}

/** Fire-and-forget wrapper for API routes. */
export function notifyTeacherBookingBestEffort(params: { kind: BookingNotifyKind; bookingId: string; actorUserId?: string | null }) {
  return notifyTeacherBooking(params).catch((error) => {
    console.error("[teacher-bookings/notify]", params.kind, error);
  });
}

/** Daily cron: remind both sides about accepted classes happening tomorrow (UTC date). */
export async function sendTeacherBookingRemindersForTomorrow() {
  const service = getSupabaseServiceClient();
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const res = await service.from("teacher_session_bookings").select("id").eq("status", "accepted").eq("session_date", tomorrow);
  const rows = (res.data ?? []) as Array<{ id: string }>;
  for (const row of rows) {
    await notifyTeacherBooking({ kind: "reminder", bookingId: row.id }).catch(() => null);
  }
  return rows.length;
}
