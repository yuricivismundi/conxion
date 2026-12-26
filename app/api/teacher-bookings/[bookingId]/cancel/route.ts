import { NextResponse, after } from "next/server";
import { notifyTeacherBookingBestEffort } from "@/lib/teacher-bookings/notify";
import { validateCsrfOrigin, csrfError } from "@/lib/security/csrf";
import { requireServiceInquiryAuth, jsonError } from "@/lib/service-inquiries/server";
import { formatShortDate, formatShortTime } from "@/lib/teacher-bookings";
import { ensureTeacherBookingThread, upsertTeacherBookingContext, emitTeacherBookingEvent, reopenTeacherSlotIfFree } from "@/lib/teacher-bookings/thread";

export const runtime = "nodejs";

type RouteParams = { params: Promise<{ bookingId: string }> };

function asString(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}


export async function POST(req: Request, { params }: RouteParams) {
  if (!validateCsrfOrigin(req)) return csrfError();
  try {
    const auth = await requireServiceInquiryAuth(req);
    if ("error" in auth) return auth.error;

    const { bookingId } = await params;
    if (!bookingId?.trim()) return jsonError("Booking id is required.", 400);

    const bookingRes = await auth.serviceClient
      .from("teacher_session_bookings")
      .select("id,teacher_id,student_id,availability_id,service_type,session_date,session_time,duration_min,note,status")
      .eq("id", bookingId)
      .maybeSingle();
    if (bookingRes.error) throw bookingRes.error;
    if (!bookingRes.data) return jsonError("Booking not found.", 404);

    const booking = bookingRes.data as {
      id: string;
      teacher_id: string;
      student_id: string;
      availability_id: string | null;
      service_type: string;
      session_date: string;
      session_time: string;
      duration_min: number | null;
      note: string | null;
      status: string;
    };

    // Only the student or teacher can cancel
    const isTeacher = booking.teacher_id === auth.userId;
    const isStudent = booking.student_id === auth.userId;
    if (!isTeacher && !isStudent) return jsonError("You do not have permission to cancel this booking.", 403);

    if (booking.status === "cancelled") return jsonError("This booking is already cancelled.", 400);
    if (booking.status === "declined") return jsonError("This booking was declined, not accepted.", 400);

    const nowIso = new Date().toISOString();

    const cancelRes = await auth.serviceClient
      .from("teacher_session_bookings")
      .update({ status: "cancelled", declined_at: nowIso } as never)
      .eq("id", booking.id);
    if (cancelRes.error) throw cancelRes.error;

    // Independent steps run together (one after another they took ~3 s):
    // give the slot back (it was locked for this booking), read the actor's name, find the chat.
    const [, actorProfileRes, threadId] = await Promise.all([
      reopenTeacherSlotIfFree({ serviceClient: auth.serviceClient, availabilityId: booking.availability_id, teacherId: booking.teacher_id, exceptBookingId: booking.id }),
      auth.serviceClient.from("profiles").select("display_name").eq("user_id", auth.userId).maybeSingle(),
      ensureTeacherBookingThread({ serviceClient: auth.serviceClient, teacherId: booking.teacher_id, studentId: booking.student_id, actorUserId: auth.userId }).catch(() => null),
    ]);
    const actorName = asString((actorProfileRes.data as { display_name?: string } | null)?.display_name) || (isTeacher ? "Teacher" : "Student");
    const dateLabel = formatShortDate(booking.session_date);
    const timeLabel = formatShortTime(booking.session_time);

    after(() => notifyTeacherBookingBestEffort({ kind: "cancelled", bookingId: booking.id, actorUserId: auth.userId }));

    // Best-effort: the chat's request bar and the "cancelled" line
    if (threadId) {
      try {
        await Promise.all([
          upsertTeacherBookingContext({ serviceClient: auth.serviceClient, threadId, meta: { bookingId: booking.id, teacherId: booking.teacher_id, studentId: booking.student_id, serviceType: booking.service_type, sessionDate: booking.session_date, sessionTime: booking.session_time, durationMin: booking.duration_min ?? null, note: booking.note ?? null }, statusTag: "cancelled" }),
          emitTeacherBookingEvent({ serviceClient: auth.serviceClient, threadId, senderId: auth.userId, body: `${actorName} cancelled the booking for ${dateLabel} at ${timeLabel}.`, statusTag: "cancelled", metadata: { booking_id: booking.id } }),
        ]);
      } catch { /* non-fatal */ }
    }

    return NextResponse.json({ ok: true, status: "cancelled" });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "Could not cancel the booking." },
      { status: 500 }
    );
  }
}
