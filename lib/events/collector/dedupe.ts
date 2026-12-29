import type { ImportEventInput } from "@/lib/events/bulk-import";
import { similarTitles } from "@/lib/events/collector/collect";
import type { getSupabaseServiceClient } from "@/lib/supabase/service-role";

type Service = ReturnType<typeof getSupabaseServiceClient>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = (service: Service) => service as any;

/** Something already listed (an event on ConXion, or a row already in the review list). */
export type KnownItem = { id: string; title: string; city: string; date: string; weekday: number; repeat: boolean; hasCover?: boolean; hostUserId?: string | null };

function weekdayOf(date: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T12:00:00Z`).getUTCDay() : -1;
}

const cityFilter = (cities: string[]) =>
  [...new Set(cities.map((c) => c.trim().replace(/["\\,()]/g, "")).filter(Boolean))].map((c) => `city.ilike."${c}"`).join(",");

/** Upcoming events on ConXion in these cities. */
export async function loadKnownEvents(service: Service, cities: string[]): Promise<KnownItem[]> {
  const filter = cityFilter(cities);
  if (!filter) return [];
  const today = new Date().toISOString().slice(0, 10);
  const { data } = await db(service)
    .from("events")
    .select("id,title,city,starts_at,cover_url,host_user_id")
    .or(filter)
    .gte("starts_at", `${today}T00:00:00Z`)
    .limit(3000);
  return ((data ?? []) as Array<{ id: string; title: string | null; city: string | null; starts_at: string | null; cover_url: string | null; host_user_id: string | null }>).map((e) => {
    const date = (e.starts_at ?? "").slice(0, 10);
    return {
      id: e.id,
      title: e.title ?? "",
      city: e.city ?? "",
      date,
      weekday: weekdayOf(date),
      repeat: false,
      hasCover: Boolean(e.cover_url),
      hostUserId: e.host_user_id,
    };
  });
}

/** Everything the weekly job found in the last months, whatever the admin decided (skipped rows must not come back). */
export async function loadQueuedItems(service: Service): Promise<KnownItem[]> {
  const since = new Date(Date.now() - 180 * 86_400_000).toISOString();
  const { data, error } = await db(service)
    .from("event_collector_queue")
    .select("id,title,city,event_date,repeat:payload->>repeat")
    .gte("found_at", since)
    .limit(10000);
  if (error) throw new Error(error.message);
  return ((data ?? []) as Array<{ id: string; title: string; city: string; event_date: string; repeat: string | null }>).map((q) => ({
    id: q.id,
    title: q.title,
    city: q.city,
    date: q.event_date,
    weekday: weekdayOf(q.event_date),
    repeat: Boolean(q.repeat),
  }));
}

const plain = (v: string) => v.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** "La Dosis London" and "La Dosis" are the same event in London. */
function withoutCity(title: string, city: string) {
  const c = plain(city).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const t = plain(title);
  if (!c) return t;
  const stripped = t.replace(new RegExp(`\\b${c}\\b`, "g"), " ").replace(/\s+/g, " ").trim();
  return stripped || t;
}

/** Same city, same date (or same weekday for weekly socials), similar title. */
export function findMatch(row: Pick<ImportEventInput, "title" | "date" | "city" | "repeat">, known: KnownItem[]) {
  const city = (row.city ?? "").trim();
  const wd = weekdayOf(row.date);
  const title = withoutCity(row.title, city);
  return (
    known.find(
      (k) =>
        plain(k.city.trim()) === plain(city) &&
        (k.date === row.date || ((Boolean(row.repeat) || k.repeat) && k.weekday === wd)) &&
        similarTitles(withoutCity(k.title, city), title)
    ) ?? null
  );
}
