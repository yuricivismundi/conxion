import { eventCoverTimeZone } from "@/lib/events/generated-cover";

/**
 * Event times are typed as wall-clock time *in the event's city*, not on the organizer's phone.
 * Before, a Barcelona social typed as 20:00 on a phone set to Tallinn time was saved as 19:00
 * Barcelona time. Event pages show times in the country's zone (eventCoverTimeZone), so the form
 * must use the same zone when it reads and writes them.
 */

export function deviceTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/** The zone an event's times are entered and shown in: its country's zone, else the device's. */
export function eventTimeZone(country: string | null | undefined) {
  return eventCoverTimeZone(country) ?? deviceTimeZone();
}

function tzOffsetMs(ts: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(ts));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? "0");
  return Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second")) - ts;
}

/** "2027-01-02T20:00" in `timeZone` → UTC ISO string; null when the value isn't a date-time. */
export function localInputToUtcIso(localValue: string, timeZone: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec((localValue ?? "").trim());
  if (!match) return null;
  const guess = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]));
  if (!Number.isFinite(guess)) return null;
  let utc = guess - tzOffsetMs(guess, timeZone);
  const second = guess - tzOffsetMs(utc, timeZone);
  if (second !== utc) utc = second;
  return new Date(utc).toISOString();
}

/** UTC ISO string → "2027-01-02T20:00" as wall-clock time in `timeZone` (for date/time inputs). */
export function utcIsoToLocalInput(iso: string | null | undefined, timeZone: string): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}

/** Keeps an event's length when its start moves: the end moves by the same amount. */
export function shiftEndWithStart(previousStart: string, nextStart: string, currentEnd: string): string {
  const prev = Date.parse(`${previousStart}:00Z`);
  const next = Date.parse(`${nextStart}:00Z`);
  const end = Date.parse(`${currentEnd}:00Z`);
  if (!Number.isFinite(prev) || !Number.isFinite(next) || !Number.isFinite(end)) return currentEnd;
  const moved = new Date(end + (next - prev));
  return moved.toISOString().slice(0, 16);
}

/** A sensible default start for a new event: today 20:00, or tomorrow 20:00 after 18:00. */
export function defaultEventStartLocal(now = new Date()): string {
  const start = new Date(now);
  if (start.getHours() >= 18) start.setDate(start.getDate() + 1);
  start.setHours(20, 0, 0, 0);
  const pad = (v: number) => String(v).padStart(2, "0");
  return `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}T20:00`;
}
