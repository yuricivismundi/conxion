import { TEACHER_BADGE_ROLE, TEACHER_INFO_ROLE_TOKENS } from "@/lib/teacher-info/types";

function normalizeRole(value: string) {
  return value.trim().toLowerCase();
}

export function hasProfileRole(roles: string[] | null | undefined, role: string) {
  const needle = normalizeRole(role);
  return (roles ?? []).some((item) => normalizeRole(item) === needle);
}

export function hasTeacherBadgeRole(roles: string[] | null | undefined) {
  return hasProfileRole(roles, TEACHER_BADGE_ROLE);
}

export function canManageTeacherInfo(roles: string[] | null | undefined) {
  const normalized = new Set((roles ?? []).map(normalizeRole));
  return TEACHER_INFO_ROLE_TOKENS.some((role) => normalized.has(role));
}

/**
 * Server check that matches what the Dance Page shows: someone takes bookings and info requests if they
 * have the Teacher role OR their Dance Page is labelled "Teacher" (any member can pick that during early
 * access, without the role). Without this, the page showed Book / Request info and the API then refused.
 */
export async function teachesOnConxion(
  client: { from: (table: string) => unknown },
  userId: string,
  roles: string[] | null | undefined
): Promise<boolean> {
  if (hasTeacherBadgeRole(roles)) return true;
  try {
    const query = client.from("teacher_profiles") as {
      select: (cols: string) => { eq: (col: string, value: string) => { maybeSingle: () => Promise<{ data: unknown }> } };
    };
    const { data } = await query.select("page_label").eq("user_id", userId).maybeSingle();
    return (data as { page_label?: string | null } | null)?.page_label === "Teacher";
  } catch {
    return false;
  }
}
