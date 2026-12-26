import type { SupabaseServiceClient } from "@/lib/supabase/service-role";

type RpcInvoker = {
  rpc: (
    fn: string,
    args?: Record<string, unknown>,
    options?: { head?: boolean; get?: boolean; count?: "exact" | "planned" | "estimated" }
  ) => Promise<{ data: unknown; error: { message?: string } | null }>;
};

function asString(value: unknown) {
  return typeof value === "string" ? value : "";
}

export type TeacherBookingThreadMeta = {
  bookingId: string;
  teacherId: string;
  studentId: string;
  serviceType: string;
  sessionDate: string;
  sessionTime: string;
  durationMin: number | null;
  note: string | null;
};

export async function ensureTeacherBookingThread(params: {
  serviceClient: SupabaseServiceClient;
  teacherId: string;
  studentId: string;
  actorUserId: string;
}): Promise<string> {
  const rpc = await (params.serviceClient as unknown as RpcInvoker).rpc("cx_ensure_pair_thread", {
    p_user_a: params.teacherId,
    p_user_b: params.studentId,
    p_actor: params.actorUserId,
  });
  if (rpc.error) throw rpc.error;
  const threadId = asString(rpc.data).trim();
  if (!threadId) throw new Error("Could not create booking thread.");
  return threadId;
}

/** Booking card fields stored on each booking message, so the chat card can show date/time and actions. */
export function teacherBookingMessageMetadata(meta: TeacherBookingThreadMeta, extra?: Record<string, unknown>) {
  return {
    booking_id: meta.bookingId,
    teacher_id: meta.teacherId,
    student_id: meta.studentId,
    service_type: meta.serviceType,
    session_date: meta.sessionDate,
    session_time: meta.sessionTime,
    duration_min: meta.durationMin,
    note: meta.note,
    ...(extra ?? {}),
  };
}

/** A booking request opens the chat for both sides (no chat activation spent), so they can agree details. */
export async function activateTeacherBookingThread(params: {
  serviceClient: SupabaseServiceClient;
  threadId: string;
  userIds: string[];
}) {
  const now = new Date();
  const monthLater = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  const client = params.serviceClient as unknown as {
    from: (t: string) => {
      update: (v: Record<string, unknown>) => {
        eq: (k: string, v: string) => { in: (k: string, v: string[]) => Promise<{ error: unknown }> };
      };
    };
  };
  await client
    .from("thread_participants")
    .update({
      messaging_state: "active",
      archived_at: null,
      activated_at: now.toISOString(),
      activation_cycle_start: now.toISOString(),
      activation_cycle_end: monthLater.toISOString(),
      state_changed_at: now.toISOString(),
    })
    .eq("thread_id", params.threadId)
    .in("user_id", params.userIds);
}

export async function upsertTeacherBookingContext(params: {
  serviceClient: SupabaseServiceClient;
  threadId: string;
  meta: TeacherBookingThreadMeta;
  statusTag: "pending" | "accepted" | "declined" | "cancelled";
}) {
  const { error } = await params.serviceClient
    .from("thread_contexts" as never)
    .upsert(
      {
        thread_id: params.threadId,
        source_table: "teacher_session_bookings",
        source_id: params.meta.bookingId,
        context_tag: "teacher_booking",
        status_tag: params.statusTag,
        title: "Private class booking",
        requester_id: params.meta.studentId,
        recipient_id: params.meta.teacherId,
        metadata: {
          booking_id: params.meta.bookingId,
          teacher_id: params.meta.teacherId,
          student_id: params.meta.studentId,
          service_type: params.meta.serviceType,
          session_date: params.meta.sessionDate,
          session_time: params.meta.sessionTime,
          duration_min: params.meta.durationMin,
          note: params.meta.note,
        },
        is_pinned: params.statusTag === "pending",
        resolved_at: params.statusTag === "pending" ? null : new Date().toISOString(),
        updated_at: new Date().toISOString(),
      } as never,
      { onConflict: "source_table,source_id" }
    );
  if (error) throw error;
}

export async function emitTeacherBookingEvent(params: {
  serviceClient: SupabaseServiceClient;
  threadId: string;
  senderId: string;
  body: string;
  statusTag: "pending" | "accepted" | "declined" | "cancelled";
  metadata?: Record<string, unknown>;
}) {
  const rpc = await (params.serviceClient as unknown as RpcInvoker).rpc("cx_emit_thread_event", {
    p_thread_id: params.threadId,
    p_sender_id: params.senderId,
    p_body: params.body,
    p_message_type: "request",
    p_context_tag: "teacher_booking",
    p_status_tag: params.statusTag,
    p_metadata: params.metadata ?? {},
  });
  if (rpc.error) throw rpc.error;
}

/**
 * A slot is locked when a student requests it. When that request is declined or withdrawn,
 * give the slot back to the teacher's calendar, unless another live booking still holds it
 * or the day has passed.
 */
export async function reopenTeacherSlotIfFree(params: {
  serviceClient: SupabaseServiceClient;
  availabilityId: string | null;
  teacherId: string;
  exceptBookingId: string;
}) {
  const { serviceClient, availabilityId, teacherId, exceptBookingId } = params;
  if (!availabilityId) return;
  try {
    const holdRes = await serviceClient
      .from("teacher_session_bookings")
      .select("id", { count: "exact", head: true })
      .eq("availability_id", availabilityId)
      .in("status", ["pending", "accepted"])
      .neq("id", exceptBookingId);
    if (holdRes.error || (holdRes.count ?? 0) > 0) return;
    const today = new Date().toISOString().slice(0, 10);
    await serviceClient
      .from("teacher_session_availability")
      .update({ is_available: true } as never)
      .eq("id", availabilityId)
      .eq("teacher_id", teacherId)
      .gte("availability_date", today);
  } catch {
    /* best effort: the teacher can re-add the slot */
  }
}
