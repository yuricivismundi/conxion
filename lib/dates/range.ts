// Calendar dates ("2027-02-10", no time) shown the same way everywhere: "Feb 10", "Feb 10–14",
// "Feb 10 – Mar 2", with the year only when it isn't this year. Trips showed 10.2.2027 and Discover 10-Feb.

function parseDay(value: string | null | undefined) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value ?? "");
  if (!m) return null;
  const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return Number.isNaN(date.getTime()) ? null : date;
}

const monthDay = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const dayOnly = new Intl.DateTimeFormat("en-US", { day: "numeric", timeZone: "UTC" });

function withYear(text: string, date: Date, now: Date) {
  return date.getUTCFullYear() === now.getUTCFullYear() ? text : `${text}, ${date.getUTCFullYear()}`;
}

/** "Feb 10" (or "Feb 10, 2028" outside this year); "" if there's no date. */
export function formatDay(value: string | null | undefined, now: Date = new Date()): string {
  const date = parseDay(value);
  return date ? withYear(monthDay.format(date), date, now) : "";
}

/** "Feb 10–14", "Feb 10 – Mar 2", "Dec 28, 2026 – Jan 3, 2027". */
export function formatDayRange(start: string | null | undefined, end: string | null | undefined, now: Date = new Date()): string {
  const a = parseDay(start);
  const b = parseDay(end);
  if (!a && !b) return "";
  if (!a || !b || a.getTime() === b.getTime()) return formatDay(start || end, now);
  if (a.getUTCFullYear() !== b.getUTCFullYear()) {
    return `${monthDay.format(a)}, ${a.getUTCFullYear()} – ${monthDay.format(b)}, ${b.getUTCFullYear()}`;
  }
  const sameMonth = a.getUTCMonth() === b.getUTCMonth();
  const text = sameMonth ? `${monthDay.format(a)}–${dayOnly.format(b)}` : `${monthDay.format(a)} – ${monthDay.format(b)}`;
  return withYear(text, b, now);
}
