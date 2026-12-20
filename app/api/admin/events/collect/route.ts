import { NextResponse } from "next/server";
import { getSupabaseServiceClient } from "@/lib/supabase/service-role";
import { getBearerToken, getSupabaseUserClient } from "@/lib/supabase/user-server-client";
import { COLLECTOR_CITIES, findCollectorCity } from "@/lib/events/collector/sources";
import { collectCity, normalizeSourceUrl, similarTitles } from "@/lib/events/collector/collect";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Max pages read by the collector per day (each page = one Claude call, ~1–2 cents). */
const COLLECTOR_DAILY_PAGES = Number(process.env.COLLECTOR_DAILY_PAGES ?? 60);

export async function GET() {
  return NextResponse.json({ ok: true, cities: COLLECTOR_CITIES.map((c) => ({ key: c.key, city: c.city, country: c.country, sources: c.sources.length })) });
}

/**
 * Admin only. { city: "tallinn" } → reads that city's public listing pages, Claude pulls out the events,
 * duplicates (across sources and with events already on ConXion) are dropped.
 * Returns rows in the importer's JSON format for review. Nothing is published here.
 */
export async function POST(req: Request) {
  const token = getBearerToken(req);
  if (!token) return NextResponse.json({ ok: false, error: "Missing auth token." }, { status: 401 });
  const { data: authData } = await getSupabaseUserClient(token).auth.getUser(token);
  if (!authData.user) return NextResponse.json({ ok: false, error: "Invalid auth token." }, { status: 401 });
  const service = getSupabaseServiceClient();
  const { data: adminRow } = await service.from("admins").select("user_id").eq("user_id", authData.user.id).maybeSingle();
  if (!adminRow) return NextResponse.json({ ok: false, error: "Not authorized." }, { status: 403 });

  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) return NextResponse.json({ ok: false, error: "ANTHROPIC_API_KEY is not set." }, { status: 503 });

  const body = (await req.json().catch(() => null)) as { city?: unknown; url?: unknown; chatText?: unknown; chatLabel?: unknown } | null;
  const city = findCollectorCity(typeof body?.city === "string" ? body.city : "");
  if (!city) return NextResponse.json({ ok: false, error: "Unknown city." }, { status: 400 });
  // Optional: one extra public link (Telegram channel, studio page…) or a chat export instead of the built-in sources.
  const extraUrl = typeof body?.url === "string" && /^https:\/\//i.test(body.url.trim()) ? normalizeSourceUrl(body.url) : "";
  const chatText = typeof body?.chatText === "string" ? body.chatText.slice(-200_000) : "";
  const chatLabel = typeof body?.chatLabel === "string" ? body.chatLabel.slice(0, 80) : "";
  const pagesNeeded = extraUrl || chatText ? (extraUrl ? 1 : 0) + (chatText ? 1 : 0) : city.sources.length;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const usage = (service as any).from("ai_usage");
  const dayStart = `${new Date().toISOString().slice(0, 10)}T00:00:00Z`;
  const used = await usage.select("id", { count: "exact", head: true }).eq("feature", "collector").gte("created_at", dayStart);
  if (used.error) return NextResponse.json({ ok: false, error: "Run 2026-12-18_ai_usage_and_event_repeat.sql first." }, { status: 503 });
  if ((used.count ?? 0) + pagesNeeded > COLLECTOR_DAILY_PAGES) {
    return NextResponse.json({ ok: false, error: `Daily limit of ${COLLECTOR_DAILY_PAGES} pages reached. Try tomorrow.` }, { status: 429 });
  }

  const { rows, reports } = await collectCity(city, apiKey, {
    urls: extraUrl ? [extraUrl] : undefined,
    chatText: chatText || undefined,
    chatLabel: chatLabel || undefined,
  });

  for (const r of reports) {
    if (r.tokens) {
      await usage
        .insert({ user_id: authData.user.id, feature: "collector", ok: r.ok, input_tokens: r.tokens.input, output_tokens: r.tokens.output })
        .then(() => null, () => null);
    }
  }

  // Drop events already on ConXion (same city, same date or same weekly weekday, similar title).
  const today = new Date().toISOString().slice(0, 10);
  const { data: existing } = await service
    .from("events")
    .select("id,title,starts_at,cover_url,host_user_id")
    .ilike("city", city.city)
    .gte("starts_at", `${today}T00:00:00Z`)
    .limit(2000);
  const known = ((existing ?? []) as Array<{ id: string; title: string | null; starts_at: string | null; cover_url: string | null; host_user_id: string | null }>).map((e) => {
    const d = (e.starts_at ?? "").slice(0, 10);
    return {
      id: e.id,
      title: e.title ?? "",
      date: d,
      weekday: d ? new Date(`${d}T12:00:00Z`).getUTCDay() : -1,
      hasCover: Boolean(e.cover_url),
      mine: e.host_user_id === authData.user!.id,
    };
  });
  const fresh: typeof rows = [];
  let flyerUpdates = 0;
  for (const r of rows) {
    const wd = new Date(`${r.date}T12:00:00Z`).getUTCDay();
    const match = known.find((k) => (k.date === r.date || (r.repeat && k.weekday === wd)) && similarTitles(k.title, r.title));
    if (!match) {
      fresh.push(r);
    } else if (r.image && !match.hasCover && match.mine) {
      // Already on ConXion without a flyer: offer just the flyer (matched by id, no duplicate is created).
      fresh.push({ ...r, update_id: match.id });
      flyerUpdates += 1;
    }
  }

  const inputTokens = reports.reduce((s, r) => s + (r.tokens?.input ?? 0), 0);
  const outputTokens = reports.reduce((s, r) => s + (r.tokens?.output ?? 0), 0);
  return NextResponse.json({
    ok: true,
    city: city.city,
    rows: fresh,
    alreadyOnConxion: rows.length - (fresh.length - flyerUpdates),
    flyerUpdates,
    reports,
    estimatedCostUsd: Number(((inputTokens * 1 + outputTokens * 5) / 1_000_000).toFixed(3)),
  });
}
