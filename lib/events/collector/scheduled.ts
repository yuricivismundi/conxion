import { normalizeImportRow, type ImportEventInput } from "@/lib/events/bulk-import";
import { collectCity } from "@/lib/events/collector/collect";
import { findMatch, loadKnownEvents, loadQueuedItems } from "@/lib/events/collector/dedupe";
import { COLLECTOR_CITIES, findCollectorCity, type CollectorCity } from "@/lib/events/collector/sources";
import type { getSupabaseServiceClient } from "@/lib/supabase/service-role";

type Service = ReturnType<typeof getSupabaseServiceClient>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = (service: Service) => service as any;

/** Max pages read by the collector per day, shared with the admin's manual runs (each page ≈ 1–2 cents). */
export const COLLECTOR_DAILY_PAGES = Number(process.env.COLLECTOR_DAILY_PAGES ?? 60);
/** Each city is read about once a week. */
const COLLECT_EVERY_MS = 6.5 * 86_400_000;

export const QUEUE_SQL_HINT = "Run scripts/sql/2026-12-29_event_collector_queue.sql first.";

/** The city read longest ago, if it's due. */
async function pickDueCity(service: Service): Promise<{ city: CollectorCity | null; error?: string }> {
  const { data, error } = await db(service).from("event_collector_runs").select("city_key,last_started_at");
  if (error) return { city: null, error: QUEUE_SQL_HINT };
  const last = new Map<string, number>(
    ((data ?? []) as Array<{ city_key: string; last_started_at: string | null }>).map((r) => [r.city_key, r.last_started_at ? Date.parse(r.last_started_at) : 0])
  );
  const due = COLLECTOR_CITIES.filter((c) => (last.get(c.key) ?? 0) < Date.now() - COLLECT_EVERY_MS).sort(
    (a, b) => (last.get(a.key) ?? 0) - (last.get(b.key) ?? 0)
  );
  return { city: due[0] ?? null };
}

/**
 * One scheduled step: read one city's listings and save what's new to the review list.
 * Nothing is published here.
 */
export async function runScheduledCollect(service: Service, apiKey: string, opts: { cityKey?: string | null; deadline: number }) {
  const picked = opts.cityKey ? { city: findCollectorCity(opts.cityKey) } : await pickDueCity(service);
  if ("error" in picked && picked.error) return { ok: false as const, error: picked.error };
  const city = picked.city;
  if (!city) return { ok: true as const, skipped: opts.cityKey ? "unknown city" : "no city due this week" };

  const usage = db(service).from("ai_usage");
  const dayStart = `${new Date().toISOString().slice(0, 10)}T00:00:00Z`;
  const used = await usage.select("id", { count: "exact", head: true }).eq("feature", "collector").gte("created_at", dayStart);
  if ((used.count ?? 0) + city.sources.length + 1 > COLLECTOR_DAILY_PAGES) {
    return { ok: true as const, city: city.city, skipped: `daily limit of ${COLLECTOR_DAILY_PAGES} pages reached` };
  }

  const runs = db(service).from("event_collector_runs");
  const started = await runs.upsert({ city_key: city.key, last_started_at: new Date().toISOString(), last_error: null }, { onConflict: "city_key" });
  if (started.error) return { ok: false as const, error: QUEUE_SQL_HINT };

  const { rows, reports } = await collectCity(city, apiKey, { deadline: opts.deadline });
  for (const r of reports) {
    if (r.tokens) {
      await db(service)
        .from("ai_usage")
        .insert({ user_id: null, feature: "collector", ok: r.ok, input_tokens: r.tokens.input, output_tokens: r.tokens.output })
        .then(() => null, () => null);
    }
  }

  const [known, queued] = await Promise.all([loadKnownEvents(service, rows.map((r) => r.city ?? city.city)), loadQueuedItems(service)]);
  const fresh = rows.filter((r) => !findMatch(r, known) && !findMatch(r, queued));
  if (fresh.length > 0) {
    const ins = await db(service)
      .from("event_collector_queue")
      .insert(
        fresh.map((r) => ({
          city_key: city.key,
          city: r.city ?? city.city,
          event_date: r.date,
          title: r.title,
          payload: r,
          source_url: r.link ?? null,
        }))
      );
    if (ins.error) return { ok: false as const, city: city.city, error: ins.error.message };
  }

  const failed = reports.filter((r) => !r.ok).map((r) => `${r.url}: ${r.error ?? "failed"}`);
  await runs
    .update({ last_finished_at: new Date().toISOString(), last_found: rows.length, last_new: fresh.length, last_error: failed.length ? failed.join(" | ").slice(0, 1000) : null })
    .eq("city_key", city.key);

  const inputTokens = reports.reduce((s, r) => s + (r.tokens?.input ?? 0), 0);
  const outputTokens = reports.reduce((s, r) => s + (r.tokens?.output ?? 0), 0);
  return {
    ok: true as const,
    city: city.city,
    found: rows.length,
    newForReview: fresh.length,
    reports: reports.map((r) => ({ url: r.url, ok: r.ok, found: r.found, chars: r.chars, error: r.error })),
    estimatedCostUsd: Number(((inputTokens * 1 + outputTokens * 5) / 1_000_000).toFixed(3)),
  };
}

/** Pending rows by city, for the weekly admin email. */
export async function pendingReviewCounts(service: Service) {
  const today = new Date().toISOString().slice(0, 10);
  const { data, error } = await db(service)
    .from("event_collector_queue")
    .select("city_key,event_date,payload")
    .eq("status", "pending")
    .limit(5000);
  if (error) return null;
  const byCity = new Map<string, number>();
  for (const q of (data ?? []) as Array<{ city_key: string; event_date: string; payload: Record<string, unknown> | null }>) {
    if (!reviewableQueueDate(q.event_date, q.payload, today)) continue;
    byCity.set(q.city_key, (byCity.get(q.city_key) ?? 0) + 1);
  }
  return [...byCity.entries()]
    .map(([key, count]) => ({ key, city: findCollectorCity(key)?.city ?? key, count }))
    .sort((a, b) => b.count - a.count);
}

/** Next date on or after today for a weekly/biweekly social found some time ago. */
export function rollQueueDateForward(date: string, repeat: string | null, today: string) {
  if (!repeat || date >= today) return date;
  const step = repeat === "biweekly" ? 14 : 7;
  const d = new Date(`${date}T12:00:00Z`);
  while (d.toISOString().slice(0, 10) < today) d.setUTCDate(d.getUTCDate() + step);
  return d.toISOString().slice(0, 10);
}

/**
 * The date a pending item would be imported for, or null when it can't be imported any more.
 * Weekly socials roll forward to their next date. One-off events drop out once they have ended, checked
 * with the importer's own rules (the city's local time, end time or a default length), so the review list
 * and the Monday email never offer something the importer would refuse as "already in the past".
 */
export function reviewableQueueDate(eventDate: string, payload: Record<string, unknown> | null, today: string): string | null {
  const repeat = typeof payload?.repeat === "string" ? payload.repeat : null;
  const date = rollQueueDateForward(eventDate, repeat, today);
  if (date < today) return null;
  const parsed = normalizeImportRow({ ...(payload ?? {}), date } as ImportEventInput, 0);
  if (parsed.errors.includes("already in the past")) return null;
  return date;
}

/**
 * Housekeeping (daily cron): one-off events that ended before yesterday leave the queue for good,
 * marked skipped (so the collector doesn't add them again). Weekly socials stay: they roll forward.
 */
export async function expireEndedQueueItems(service: Service) {
  const cutoff = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const { data, error } = await db(service)
    .from("event_collector_queue")
    .update({ status: "skipped", decided_at: new Date().toISOString() })
    .eq("status", "pending")
    .lt("event_date", cutoff)
    .is("payload->>repeat", null)
    .select("id");
  if (error) return { ok: false as const, error: error.message as string };
  return { ok: true as const, expired: ((data ?? []) as unknown[]).length };
}
