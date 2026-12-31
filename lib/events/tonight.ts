/**
 * "Where are you dancing tonight?" on the landing page: the next events, grouped by city.
 * Pure functions (no database), so they can be tested. The loader is in tonight-server.ts.
 */
import { eventCoverTimeZone } from "@/lib/events/generated-cover";

/** What the landing needs from an event. */
export type TonightSource = {
  id: string;
  title: string;
  city: string;
  country: string;
  venue: string | null;
  startsAt: string;
  endsAt: string;
};

export type TonightEvent = { id: string; title: string; venue: string | null; day: string; time: string };
export type TonightCity = { city: string; country: string; count: number; events: TonightEvent[] };

/** Events this many days ahead count for a city. */
export const TONIGHT_WINDOW_DAYS = 14;

const key = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();

const capitalize = (value: string, locale: string) => value.charAt(0).toLocaleUpperCase(locale) + value.slice(1);

/** Calendar day (as a day number) of a moment, seen from a time zone. */
function dayNumber(date: Date, timeZone: string) {
  const [year, month, day] = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" })
    .format(date)
    .split("-")
    .map(Number);
  return Date.UTC(year, month - 1, day) / 86_400_000;
}

/** "Today" / "Tomorrow" / "Fri, Jan 8" and "21:15", in the event's own time zone. */
export function tonightWhen(event: Pick<TonightSource, "startsAt" | "country">, now: Date, locale: string) {
  const start = new Date(event.startsAt);
  const zone = eventCoverTimeZone(event.country);
  const timeZone = zone ?? "UTC";
  // Already started (a festival that began yesterday) is still "today".
  const days = Math.max(0, dayNumber(start, timeZone) - dayNumber(now, timeZone));
  const day =
    days <= 1
      ? new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(days, "day")
      : new Intl.DateTimeFormat(locale, { timeZone, weekday: "short", day: "numeric", month: "short" }).format(start);
  const time = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit" }).format(start);
  // Unknown time zone, or midnight (imported without a time): the day only, rather than a wrong hour.
  return { day: capitalize(day, locale), time: zone && time !== "00:00" && start >= now ? time : "" };
}

/** Cities with the most upcoming events first, each with its next few events. */
export function groupTonightByCity(
  events: TonightSource[],
  { now = new Date(), locale = "en", perCity = 3, maxCities = 8 }: { now?: Date; locale?: string; perCity?: number; maxCities?: number } = {}
): TonightCity[] {
  const until = now.getTime() + TONIGHT_WINDOW_DAYS * 86_400_000;
  const groups = new Map<string, TonightSource[]>();
  for (const event of events) {
    if (!event.city.trim()) continue;
    if (new Date(event.endsAt) < now || new Date(event.startsAt).getTime() > until) continue;
    const id = `${key(event.city)}|${key(event.country)}`;
    groups.set(id, [...(groups.get(id) ?? []), event]);
  }
  return [...groups.values()]
    .sort((a, b) => b.length - a.length || a[0].city.localeCompare(b[0].city))
    .slice(0, maxCities)
    .map((list) => ({
      city: list[0].city.trim(),
      country: list[0].country,
      count: list.length,
      events: [...list]
        .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
        .slice(0, perCity)
        .map((event) => ({ id: event.id, title: event.title, venue: event.venue, ...tonightWhen(event, now, locale) })),
    }));
}

/** Puts the visitor's city first, else a city in their country. `countryCode` is ISO ("EE"). */
export function visitorCityFirst(cities: TonightCity[], visitor: { city?: string | null; countryCode?: string | null }): TonightCity[] {
  const city = key(visitor.city ?? "");
  let index = city ? cities.findIndex((item) => key(item.city) === city) : -1;
  if (index < 0 && visitor.countryCode && /^[a-z]{2}$/i.test(visitor.countryCode)) {
    const country = key(new Intl.DisplayNames(["en"], { type: "region" }).of(visitor.countryCode.toUpperCase()) ?? "");
    index = cities.findIndex((item) => key(item.country) === country);
  }
  return index > 0 ? [cities[index], ...cities.filter((_, i) => i !== index)] : cities;
}
