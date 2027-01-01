import { eventCoverTimeZone, generatedEventCoverPath } from "@/lib/events/generated-cover";
import {
  type EventAccessType,
  type EventChatMode,
  legacyVisibilityFromAccessType,
  normalizeEventAccessType,
  normalizeEventChatMode,
} from "@/lib/events/access";

export type EventVisibility = "public" | "private";
export type EventStatus = "draft" | "published" | "cancelled";
export type EventCoverStatus = "pending" | "approved" | "rejected";
export type EventMemberStatus = "host" | "interested" | "going" | "waitlist" | "not_interested" | "left";
export type EventRequestStatus = "pending" | "accepted" | "declined" | "cancelled";

export type EventLink = {
  label: string;
  url: string;
  type: string;
};

export type EventRecord = {
  /** IANA zone of the event's country (times are shown in the city's own time). Null: viewer's zone. */
  timeZone: string | null;
  id: string;
  hostUserId: string;
  title: string;
  description: string | null;
  eventType: string;
  accessType: EventAccessType;
  chatMode: EventChatMode;
  styles: string[];
  visibility: EventVisibility;
  city: string;
  country: string;
  venueName: string | null;
  venueAddress: string | null;
  startsAt: string;
  endsAt: string;
  capacity: number | null;
  maxMembers: number | null;
  showGuestList: boolean;
  guestsCanInvite: boolean;
  approveMessages: boolean;
  coverUrl: string | null;
  coverStatus: EventCoverStatus;
  coverReviewedBy: string | null;
  coverReviewedAt: string | null;
  coverReviewNote: string | null;
  hiddenByAdmin: boolean;
  /** Imported by an admin from public info; the host account is not the organizer. */
  curated: boolean;
  organizerName: string | null;
  hiddenReason: string | null;
  links: EventLink[];
  status: EventStatus;
  inviteToken: string | null;
  createdAt: string;
  updatedAt: string;
};

export type EventMemberRecord = {
  id: string;
  eventId: string;
  userId: string;
  memberRole: string;
  status: EventMemberStatus;
  joinedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type EventRequestRecord = {
  id: string;
  eventId: string;
  requesterId: string;
  note: string | null;
  status: EventRequestStatus;
  decidedBy: string | null;
  decidedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type LiteProfile = {
  userId: string;
  displayName: string;
  city: string;
  country: string;
  avatarUrl: string | null;
};

const EVENT_SAMPLE_HEROES = [
  "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?q=80&w=1200&auto=format&fit=crop",
  "https://images.unsplash.com/photo-1470229722913-7c0e2dbbafd3?q=80&w=1200&auto=format&fit=crop",
  "https://images.unsplash.com/photo-1493225457124-a3eb161ffa5f?q=80&w=1200&auto=format&fit=crop",
  "https://images.unsplash.com/photo-1516450360452-9312f5e86fc7?q=80&w=1200&auto=format&fit=crop",
  "https://images.unsplash.com/photo-1571266028243-d220c9c3b8f5?q=80&w=1200&auto=format&fit=crop",
] as const;

function stableSampleHeroIndex(seed: string) {
  if (!seed) return 0;
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return hash % EVENT_SAMPLE_HEROES.length;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function pickString(row: Record<string, unknown>, key: string, fallback = "") {
  const value = row[key];
  return typeof value === "string" ? value : fallback;
}

function pickNullableString(row: Record<string, unknown>, key: string) {
  const value = row[key];
  return typeof value === "string" && value.trim() ? value : null;
}

function pickNumber(row: Record<string, unknown>, key: string) {
  const value = row[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function parseLinks(rawLinks: unknown): EventLink[] {
  const linksSource =
    typeof rawLinks === "string"
      ? (() => {
          try {
            return JSON.parse(rawLinks) as unknown;
          } catch {
            return [];
          }
        })()
      : rawLinks;

  if (!Array.isArray(linksSource)) return [];

  return linksSource
    .map((raw) => {
      const row = asRecord(raw);
      const url = pickString(row, "url").trim();
      if (!url) return null;
      return {
        label: pickString(row, "label") || pickString(row, "type") || "Link",
        url,
        type: pickString(row, "type") || "link",
      } satisfies EventLink;
    })
    .filter((link): link is EventLink => Boolean(link));
}

function parseStyles(rawStyles: unknown): string[] {
  if (Array.isArray(rawStyles)) {
    return rawStyles
      .map((item) => (typeof item === "string" ? item.trim().toLowerCase() : ""))
      .filter((item) => item.length > 0);
  }

  if (typeof rawStyles === "string" && rawStyles.trim().startsWith("{") && rawStyles.trim().endsWith("}")) {
    return rawStyles
      .slice(1, -1)
      .split(",")
      .map((item) => item.trim().replace(/^\"|\"$/g, "").toLowerCase())
      .filter((item) => item.length > 0);
  }

  return [];
}

function normalizeEventVisibility(raw: string, accessType: EventAccessType): EventVisibility {
  if (raw === "private" || raw === "public") return raw;
  return legacyVisibilityFromAccessType(accessType);
}

function normalizeEventStatus(raw: string): EventStatus {
  if (raw === "draft" || raw === "cancelled") return raw;
  return "published";
}

function normalizeCoverStatus(raw: string): EventCoverStatus {
  if (raw === "approved" || raw === "rejected") return raw;
  return "pending";
}

function normalizeMemberStatus(raw: string): EventMemberStatus {
  if (
    raw === "host" ||
    raw === "interested" ||
    raw === "going" ||
    raw === "waitlist" ||
    raw === "not_interested" ||
    raw === "left"
  ) {
    return raw;
  }
  return "going";
}

function normalizeRequestStatus(raw: string): EventRequestStatus {
  if (raw === "pending" || raw === "accepted" || raw === "declined" || raw === "cancelled") return raw;
  return "pending";
}

export function mapEventRows(rows: unknown[]): EventRecord[] {
  return rows
    .map((raw) => {
      const row = asRecord(raw);
      const id = pickString(row, "id");
      const hostUserId = pickString(row, "host_user_id");
      const startsAt = pickString(row, "starts_at");
      const endsAt = pickString(row, "ends_at");
      const createdAt = pickString(row, "created_at");
      const updatedAt = pickString(row, "updated_at");

      if (!id || !hostUserId || !startsAt || !endsAt || !createdAt || !updatedAt) return null;

      const accessType = normalizeEventAccessType(pickString(row, "event_access_type"), pickString(row, "visibility"));

      return {
        id,
        hostUserId,
        title: pickString(row, "title") || "Untitled Event",
        description: pickNullableString(row, "description"),
        eventType: pickString(row, "event_type") || "Social",
        accessType,
        chatMode: normalizeEventChatMode(pickString(row, "chat_mode"), accessType),
        styles: parseStyles(row.styles),
        visibility: normalizeEventVisibility(pickString(row, "visibility"), accessType),
        city: pickString(row, "city"),
        country: pickString(row, "country"),
        timeZone: eventCoverTimeZone(pickString(row, "country")),
        venueName: pickNullableString(row, "venue_name"),
        venueAddress: pickNullableString(row, "venue_address"),
        startsAt,
        endsAt,
        capacity: pickNumber(row, "capacity"),
        maxMembers: pickNumber(row, "max_members"),
        showGuestList: row.show_guest_list !== false,
        guestsCanInvite: row.guests_can_invite === true,
        approveMessages: row.approve_messages === true,
        coverUrl: pickNullableString(row, "cover_url"),
        coverStatus: normalizeCoverStatus(pickString(row, "cover_status")),
        coverReviewedBy: pickNullableString(row, "cover_reviewed_by"),
        coverReviewedAt: pickNullableString(row, "cover_reviewed_at"),
        coverReviewNote: pickNullableString(row, "cover_review_note"),
        hiddenByAdmin: row.hidden_by_admin === true,
        curated: row.curated === true,
        organizerName: pickNullableString(row, "organizer_name"),
        hiddenReason: pickNullableString(row, "hidden_reason"),
        links: parseLinks(row.links),
        status: normalizeEventStatus(pickString(row, "status")),
        inviteToken: pickNullableString(row, "invite_token"),
        createdAt,
        updatedAt,
      } satisfies EventRecord;
    })
    .filter((event): event is EventRecord => Boolean(event));
}

export function mapEventMemberRows(rows: unknown[]): EventMemberRecord[] {
  return rows
    .map((raw) => {
      const row = asRecord(raw);
      const id = pickString(row, "id");
      const eventId = pickString(row, "event_id");
      const userId = pickString(row, "user_id");
      const createdAt = pickString(row, "created_at");
      const updatedAt = pickString(row, "updated_at");
      if (!id || !eventId || !userId || !createdAt || !updatedAt) return null;

      return {
        id,
        eventId,
        userId,
        memberRole: pickString(row, "member_role") || "guest",
        status: normalizeMemberStatus(pickString(row, "status")),
        joinedAt: pickNullableString(row, "joined_at"),
        createdAt,
        updatedAt,
      } satisfies EventMemberRecord;
    })
    .filter((member): member is EventMemberRecord => Boolean(member));
}

export function mapEventRequestRows(rows: unknown[]): EventRequestRecord[] {
  return rows
    .map((raw) => {
      const row = asRecord(raw);
      const id = pickString(row, "id");
      const eventId = pickString(row, "event_id");
      const requesterId = pickString(row, "requester_id");
      const createdAt = pickString(row, "created_at");
      const updatedAt = pickString(row, "updated_at");
      if (!id || !eventId || !requesterId || !createdAt || !updatedAt) return null;

      return {
        id,
        eventId,
        requesterId,
        note: pickNullableString(row, "note"),
        status: normalizeRequestStatus(pickString(row, "status")),
        decidedBy: pickNullableString(row, "decided_by"),
        decidedAt: pickNullableString(row, "decided_at"),
        createdAt,
        updatedAt,
      } satisfies EventRequestRecord;
    })
    .filter((request): request is EventRequestRecord => Boolean(request));
}

export function getEventMemberLimit(event: Pick<EventRecord, "accessType" | "maxMembers" | "capacity">) {
  if (event.accessType === "private_group") return event.maxMembers ?? 25;
  return event.maxMembers ?? event.capacity;
}

export function mapProfileRows(rows: unknown[]): Record<string, LiteProfile> {
  const map: Record<string, LiteProfile> = {};
  rows.forEach((raw) => {
    const row = asRecord(raw);
    const userId = pickString(row, "user_id");
    if (!userId) return;
    map[userId] = {
      userId,
      displayName: pickString(row, "display_name") || "Member",
      city: pickString(row, "city"),
      country: pickString(row, "country"),
      avatarUrl: pickNullableString(row, "avatar_url"),
    };
  });
  return map;
}

export function pickEventFallbackHeroUrl(
  event: Pick<EventRecord, "city" | "country"> &
    Partial<Pick<EventRecord, "startsAt" | "venueName" | "styles" | "eventType">> & { id?: string; title?: string }
) {
  // Events without a flyer get a generated ConXion cover with their own title, style, day and venue.
  if (event.id) {
    return generatedEventCoverPath({
      id: event.id,
      title: event.title,
      startsAt: event.startsAt,
      venueName: event.venueName,
      city: event.city,
      country: event.country,
      styles: event.styles,
      eventType: event.eventType,
    });
  }
  // No id (e.g. a draft preview): vary by title so a city's events don't all share one picture.
  const sampleSeed = (event.id || event.title || [event.city, event.country].filter(Boolean).join("|")).toLowerCase();
  return EVENT_SAMPLE_HEROES[stableSampleHeroIndex(sampleSeed)];
}

export function pickEventHeroUrl(
  event: Pick<EventRecord, "coverUrl" | "coverStatus" | "city" | "country"> &
    Partial<Pick<EventRecord, "startsAt" | "venueName" | "styles" | "eventType">> & { id?: string; title?: string }
) {
  if (event.coverUrl && event.coverStatus !== "rejected") return event.coverUrl;
  return pickEventFallbackHeroUrl(event);
}

function parseDate(value: string | null | undefined) {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/** Day key (YYYY-MM-DD) in a zone, to compare calendar days the way the city sees them. */
export function dayKeyInZone(date: Date, timeZone?: string | null) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timeZone ?? undefined, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

export function formatShortDate(value: string | null | undefined, timeZone?: string | null) {
  const date = parseDate(value);
  if (!date) return "-";
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: timeZone ?? undefined }).format(date);
}

export function formatDateTime(value: string | null | undefined, timeZone?: string | null) {
  const date = parseDate(value);
  if (!date) return "-";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: timeZone ?? undefined,
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    hourCycle: "h23",
    minute: "2-digit",
  }).format(date);
}

export function formatEventRange(start: string, end: string, timeZone?: string | null) {
  const startDate = parseDate(start);
  const endDate = parseDate(end);
  if (!startDate || !endDate) return "Date not available";
  const tz = timeZone ?? undefined;

  // Same day, or an overnight social (ends within 24h): show one date and the two times.
  const sameDay = dayKeyInZone(startDate, timeZone) === dayKeyInZone(endDate, timeZone);
  const overnight = !sameDay && endDate.getTime() > startDate.getTime() && endDate.getTime() - startDate.getTime() < 24 * 60 * 60 * 1000;
  if (sameDay || overnight) {
    const day = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: tz }).format(startDate);
    const startTime = new Intl.DateTimeFormat("en-US", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: tz }).format(startDate);
    const endTime = new Intl.DateTimeFormat("en-US", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: tz }).format(endDate);
    return `${day} • ${startTime} – ${endTime}`;
  }

  const startText = formatDateTime(start, timeZone);
  const endText = formatDateTime(end, timeZone);
  return `${startText} - ${endText}`;
}

export function monthToken(value: string | null | undefined, timeZone?: string | null) {
  const date = parseDate(value);
  if (!date) return "";
  return new Intl.DateTimeFormat("en-US", { month: "short", timeZone: timeZone ?? undefined }).format(date).toUpperCase();
}

export function dayToken(value: string | null | undefined, timeZone?: string | null) {
  const date = parseDate(value);
  if (!date) return "";
  return new Intl.DateTimeFormat("en-US", { day: "2-digit", timeZone: timeZone ?? undefined }).format(date);
}

function escapeRegExp(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * The place to look up in Maps: venue, street address, city and country, without repeats and without
 * "between X and Y" street hints ("Av. Montevideo entre Toronto y Bogotá"), which make Google find nothing.
 */
export function mapsQueryText(event: Pick<EventRecord, "venueName" | "venueAddress" | "city" | "country">) {
  const venue = (event.venueName ?? "").replace(/\s+/g, " ").trim();
  const place: string[] = [];
  const add = (value: string | null | undefined) => {
    const text = (value ?? "").replace(/\s+/g, " ").trim();
    if (!text) return;
    const repeat = new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(text)}($|[^\\p{L}\\p{N}])`, "iu");
    if (place.some((part) => repeat.test(part)) || text.toLowerCase() === venue.toLowerCase()) return;
    place.push(text);
  };
  (event.venueAddress ?? "")
    .replace(/\s+(entre|between)\s[^,]*/gi, "")
    .split(",")
    .forEach(add);
  add(event.city);
  add(event.country);
  return [venue, ...place].filter(Boolean).join(", ");
}

export function buildMapsUrl(event: EventRecord) {
  const query = mapsQueryText(event);
  if (!query) return null;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}
