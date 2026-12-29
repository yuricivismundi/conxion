import type { CollectorCity } from "@/lib/events/collector/sources";
import type { ImportEventInput } from "@/lib/events/bulk-import";

const USER_AGENT = "ConXionEventsBot/1.0 (+https://conxion.social; dance events calendar)";
const MAX_PAGE_CHARS = 60_000;
const MODEL = process.env.ANTHROPIC_COLLECTOR_MODEL?.trim() || process.env.ANTHROPIC_FLYER_MODEL?.trim() || "claude-haiku-4-5";

export type SourceReport = { url: string; ok: boolean; status: number | null; found: number; chars?: number; error?: string; tokens?: { input: number; output: number } };

/** HTML → readable text that keeps links as "text (url)" so the model can cite event pages. */
export function htmlToText(html: string, baseUrl: string) {
  let s = html;
  s = s.replace(/<(script|style|noscript|svg|iframe|template|head)[\s\S]*?<\/\1>/gi, " ");
  s = s.replace(/<!--[\s\S]*?-->/g, " ");
  // Site menus (often hundreds of city links) would fill the page budget before the listings start.
  const main = s.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1];
  if (main && main.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").length >= 500) s = main;
  else s = s.replace(/<(header|footer)\b[\s\S]*?<\/\1>/gi, " ");
  s = s.replace(/<nav\b[\s\S]*?<\/nav>/gi, " ");
  s = s.replace(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, inner: string) => {
    const text = inner.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    let url = href;
    try {
      url = new URL(href, baseUrl).toString();
    } catch {
      /* keep raw */
    }
    if (!text) return " ";
    if (/^(mailto:|tel:|javascript:|#)/i.test(href)) return ` ${text} `;
    return ` ${text} (${url}) `;
  });
  s = s.replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article)\b[^>]*>/gi, "\n");
  s = s.replace(/<[^>]+>/g, " ");
  s = s
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_m, n: string) => String.fromCharCode(Number(n)));
  s = s.replace(/[ \t\f\v]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
  return s.slice(0, MAX_PAGE_CHARS);
}

const TOOL = {
  name: "dance_events",
  description: "Return the public dance events (socials, parties, festivals, congresses, workshops, bootcamps) found on the page.",
  input_schema: {
    type: "object",
    properties: {
      events: {
        type: "array",
        items: {
          type: "object",
          properties: {
            title: { type: "string", description: "Short event name, max 60 chars, no date in it" },
            kind: { type: "string", enum: ["social", "party", "festival", "workshop", "class_only"] },
            styles: { type: "array", items: { type: "string" }, description: "lowercase: salsa, bachata, kizomba, zouk, urban kiz, west coast swing, tango…" },
            date: { type: "string", description: "Next upcoming date, YYYY-MM-DD" },
            end_date: { type: "string", description: "Last day for multi-day events, else empty" },
            start_time: { type: "string", description: "HH:MM 24h, empty if unknown" },
            end_time: { type: "string", description: "HH:MM 24h, empty if unknown" },
            repeat: { type: "string", enum: ["none", "weekly", "biweekly"], description: "weekly if it happens every week on the same weekday" },
            venue_name: { type: "string" },
            venue_address: { type: "string" },
            city: { type: "string", description: "Town or city where it happens (not a region)" },
            country: { type: "string", description: "English name" },
            organizer: { type: "string" },
            price_text: { type: "string" },
            summary: {
              type: "string",
              description: "1–2 sentences IN YOUR OWN WORDS (never copy the page): what it is, styles, lesson before the party, price if known. 40–200 chars.",
            },
            event_url: { type: "string", description: "The event's own page or ticket link from the page text (absolute URL)" },
          },
          required: ["title", "kind", "styles", "date", "repeat", "city", "summary", "event_url"],
        },
      },
    },
    required: ["events"],
  },
} as const;

type RawEvent = {
  title?: string;
  kind?: string;
  styles?: string[];
  date?: string;
  end_date?: string;
  start_time?: string;
  end_time?: string;
  repeat?: string;
  venue_name?: string;
  venue_address?: string;
  city?: string;
  country?: string;
  organizer?: string;
  price_text?: string;
  summary?: string;
  event_url?: string;
};

/** t.me/name → t.me/s/name (the public, server-rendered preview of a channel). */
export function normalizeSourceUrl(raw: string) {
  const url = raw.trim();
  const tg = url.match(/^https?:\/\/(?:www\.)?(?:t\.me|telegram\.me)\/(?!s\/)([A-Za-z0-9_]{4,})\/?$/i);
  if (tg) return `https://t.me/s/${tg[1]}`;
  return url;
}

async function fetchPage(url: string, timeoutMs = 15_000) {
  const res = await fetch(url, {
    headers: { "user-agent": USER_AGENT, accept: "text/html,application/xhtml+xml", "accept-language": "en,es;q=0.8" },
    redirect: "follow",
    signal: AbortSignal.timeout(timeoutMs),
  });
  const html = res.ok ? await res.text() : "";
  return { status: res.status, ok: res.ok, html };
}

async function extract(apiKey: string, city: CollectorCity, url: string, text: string, isChat = false, timeoutMs = 50_000) {
  const today = new Date().toISOString().slice(0, 10);
  const prompt = [
    isChat
      ? `Today is ${today}. This is an export of a dance community chat (WhatsApp/Telegram) in ${city.city}, ${city.country}. Messages are dated; announcements of parties, socials, workshops and festivals are what matter. Ignore chatter. Never include people's names, phone numbers or private details in summaries.`
      : `Today is ${today}. This is a public listing page for dance events in or near ${city.city}, ${city.country}. Source: ${url}`,
    "Call dance_events with every social, party, festival, congress, workshop or bootcamp that happens from today on.",
    `Only events in ${city.city} itself (not other towns), except festivals and congresses: those are wanted anywhere in ${city.country}, with their real city.`,
    "Ignore regular classes and courses unless they end with a social/party (then kind = social).",
    "A recurring social listed on several dates is ONE event: give its next date and repeat = weekly (or biweekly).",
    "Festivals and one-off parties: repeat = none. Never invent times, venues or prices; leave them empty if not shown.",
    "",
    "PAGE TEXT:",
    text,
  ].join("\n");

  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 6000,
      tools: [TOOL],
      tool_choice: { type: "tool", name: TOOL.name },
      messages: [{ role: "user", content: prompt }],
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const json = (await res.json().catch(() => null)) as {
    content?: Array<{ type: string; input?: { events?: RawEvent[] } }>;
    usage?: { input_tokens?: number; output_tokens?: number };
    stop_reason?: string;
    error?: { message?: string };
  } | null;
  if (!res.ok) throw new Error(json?.error?.message ?? `Claude error ${res.status}`);
  const events = json?.content?.find((c) => c.type === "tool_use")?.input?.events ?? [];
  return {
    events: Array.isArray(events) ? events : [],
    cut: json?.stop_reason === "max_tokens",
    tokens: { input: json?.usage?.input_tokens ?? 0, output: json?.usage?.output_tokens ?? 0 },
  };
}

/** Busy listings (London: 150+ events a month) don't fit one answer, so long pages are read in parts, side by side. */
const CHUNK_CHARS = 12_000;

function chunkText(text: string) {
  const parts: string[] = [];
  let rest = text;
  while (rest.length > CHUNK_CHARS) {
    let cut = rest.lastIndexOf("\n", CHUNK_CHARS);
    if (cut < CHUNK_CHARS / 2) cut = CHUNK_CHARS;
    parts.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  if (rest.trim()) parts.push(rest);
  return parts;
}

async function extractAll(apiKey: string, city: CollectorCity, url: string, text: string, isChat: boolean, timeoutMs: number) {
  const results = await Promise.allSettled(chunkText(text).map((part) => extract(apiKey, city, url, part, isChat, timeoutMs)));
  const ok = results.filter((r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof extract>>> => r.status === "fulfilled").map((r) => r.value);
  if (ok.length === 0) {
    const first = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
    throw first?.reason instanceof Error ? first.reason : new Error("Claude error");
  }
  return {
    events: ok.flatMap((r) => r.events),
    parts: results.length,
    failedParts: results.length - ok.length,
    cutParts: ok.filter((r) => r.cut).length,
    tokens: { input: ok.reduce((n, r) => n + r.tokens.input, 0), output: ok.reduce((n, r) => n + r.tokens.output, 0) },
  };
}

export function normalizeTitle(value: string) {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\b(19|20)\d{2}\b/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\b(at|en|in|the|la|el|de|del|and|y|&)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function weekday(date: string) {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).getUTCDay();
}

const TYPE_BY_KIND: Record<string, string> = { social: "Social", party: "Social", festival: "Festival", workshop: "Workshop" };

function toImportRow(e: RawEvent, city: CollectorCity, sourceUrl: string): ImportEventInput | null {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(e.date ?? "") ? (e.date as string) : "";
  const title = (e.title ?? "").trim().slice(0, 60);
  if (!date || !title || e.kind === "class_only") return null;
  const today = new Date().toISOString().slice(0, 10);
  if (date < today) return null;
  const horizon = new Date(Date.now() + (e.kind === "festival" ? 400 : 90) * 86_400_000).toISOString().slice(0, 10);
  if (date > horizon) return null;
  // The collector's own city; festivals anywhere in the same country keep their real city.
  const eventCity = (e.city ?? "").trim() || city.city;
  const sameCity = eventCity.toLowerCase() === city.city.toLowerCase();
  const sameCountry = !(e.country ?? "").trim() || (e.country ?? "").trim().toLowerCase() === city.country.toLowerCase();
  if (!sameCity && !(e.kind === "festival" && sameCountry)) return null;
  const time = (v?: string) => (/^\d{2}:\d{2}$/.test(v ?? "") ? (v as string) : "");
  const start = time(e.start_time) || (e.kind === "festival" ? "18:00" : "20:00");
  const summary = (e.summary ?? "").trim();
  const price = (e.price_text ?? "").trim();
  let description = summary;
  if (price && !summary.toLowerCase().includes(price.toLowerCase())) description += ` Entry: ${price}.`;
  description += ` Details may change: check with the organizer before you go.`;
  const link = /^https?:\/\//i.test(e.event_url ?? "") ? (e.event_url as string) : sourceUrl;
  const repeat = e.kind !== "festival" && (e.repeat === "weekly" || e.repeat === "biweekly") ? e.repeat : undefined;
  return {
    title,
    date,
    start,
    ...(time(e.end_time) ? { end: time(e.end_time) } : {}),
    ...(/^\d{4}-\d{2}-\d{2}$/.test(e.end_date ?? "") && (e.end_date as string) > date ? { end_date: e.end_date } : {}),
    ...(repeat ? { repeat } : {}),
    venue: (e.venue_name ?? "").trim() || TBA_VENUE,
    ...(e.venue_address?.trim() ? { address: e.venue_address.trim() } : {}),
    city: sameCity ? city.city : eventCity.slice(0, 80),
    country: city.country,
    type: TYPE_BY_KIND[e.kind ?? ""] ?? "Social",
    styles: (e.styles ?? []).map((s) => s.trim().toLowerCase()).filter(Boolean).slice(0, 6),
    description: description.slice(0, 1500),
    ...(link ? { link } : {}),
    ...(e.organizer?.trim() ? { organizer: e.organizer.trim() } : {}),
  };
}

/** When it happens: the date, or the weekday for weekly socials. */
export function slotKey(row: Pick<ImportEventInput, "date" | "repeat">) {
  return row.repeat ? `w${weekday(row.date)}` : row.date;
}

/** Same event under two names? ("Blue Bachata Mondays" vs "Blue Bachata Mondays at Casa de Baile") */
export function similarTitles(a: string, b: string) {
  const x = normalizeTitle(a);
  const y = normalizeTitle(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  if (short.length >= 8 && long.includes(short)) return true;
  const ta = new Set(x.split(" "));
  const tb = new Set(y.split(" "));
  const inter = [...ta].filter((t) => tb.has(t)).length;
  return inter / new Set([...ta, ...tb]).size >= 0.6;
}

const TBA_VENUE = "Venue to be announced";
const MAX_VENUE_LOOKUPS = 30;

const VENUE_TOOL = {
  name: "venue",
  description: "The event's venue and street address as printed on the page. Leave empty if not shown. Never guess.",
  input_schema: {
    type: "object",
    properties: {
      venue_name: { type: "string" },
      address: { type: "string", description: "Street address (street + number, optionally postcode). Empty if the page shows none." },
    },
    required: ["venue_name", "address"],
  },
} as const;

/** The part of an event page around "Location"/"Venue" (any language), so the lookup stays cheap. */
function venueWindow(text: string) {
  const m = text.search(/\b(Location|Venue|Ubicaci[oó]n|Lugar|Lieu|Ort|Veranstaltungsort|Luogo|Address|Direcci[oó]n)\b/i);
  return m >= 0 ? text.slice(Math.max(0, m - 300), m + 1500) : text.slice(0, 5000);
}

const MAX_EVENT_PAGES = 40;

/** The page's share image (og:image / twitter:image), absolute. That's the event flyer on most listing sites. */
export function shareImage(html: string, baseUrl: string) {
  const m =
    html.match(/<meta[^>]+(?:property|name)=["'](?:og:image(?::secure_url)?|twitter:image)["'][^>]*content=["']([^"']+)["']/i) ??
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["'](?:og:image|twitter:image)["']/i);
  if (!m) return null;
  try {
    const url = new URL(m[1].replace(/&amp;/g, "&"), baseUrl);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

/**
 * Open each event's own page once: take its flyer (share image) and, for events listed without a venue,
 * the venue + address (only when the page shows an address).
 */
async function enrichFromEventPages(apiKey: string, rows: ImportEventInput[], listingUrls: Set<string>, timeLeft: () => number = () => Infinity) {
  const targets = rows
    .filter((r) => r.link && !listingUrls.has(r.link) && /^https:\/\//i.test(r.link))
    .slice(0, MAX_EVENT_PAGES);
  let input = 0;
  let output = 0;
  let filled = 0;
  let venueLooked = 0;
  await Promise.all(
    targets.map(async (row) => {
      try {
        const page = await fetchPage(row.link as string, Math.max(1_000, Math.min(15_000, timeLeft() - 12_000)));
        if (!page.ok) return;
        const image = shareImage(page.html, row.link as string);
        if (image && !/logo|placeholder|default|favicon/i.test(image)) row.image = image;
        if (row.venue !== TBA_VENUE || venueLooked >= MAX_VENUE_LOOKUPS) return;
        venueLooked += 1;
        const text = venueWindow(htmlToText(page.html, row.link as string));
        const res = await fetch("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
          body: JSON.stringify({
            model: MODEL,
            max_tokens: 200,
            tools: [VENUE_TOOL],
            tool_choice: { type: "tool", name: VENUE_TOOL.name },
            messages: [{ role: "user", content: `Event: ${row.title} (${row.city}). Find its venue and street address.\n\n${text}` }],
          }),
          signal: AbortSignal.timeout(Math.max(1_000, Math.min(20_000, timeLeft() - 1_000))),
        });
        const json = (await res.json().catch(() => null)) as {
          content?: Array<{ type: string; input?: { venue_name?: string; address?: string } }>;
          usage?: { input_tokens?: number; output_tokens?: number };
        } | null;
        input += json?.usage?.input_tokens ?? 0;
        output += json?.usage?.output_tokens ?? 0;
        const v = json?.content?.find((c) => c.type === "tool_use")?.input;
        const address = (v?.address ?? "").trim();
        const venue = (v?.venue_name ?? "").trim();
        // Only when the page actually shows an address.
        if (address.length >= 5 && !/unknown|tba|n\/a/i.test(address)) {
          row.address = address.slice(0, 180);
          row.venue = (venue && !/unknown|tba|n\/a/i.test(venue) ? venue : address).slice(0, 120);
          filled += 1;
        }
      } catch {
        /* keep "Venue to be announced" */
      }
    })
  );
  // The same image on several events is the site's generic picture, not a flyer.
  const counts = new Map<string, number>();
  for (const r of rows) if (r.image) counts.set(r.image, (counts.get(r.image) ?? 0) + 1);
  let images = 0;
  for (const r of rows) {
    if (r.image && (counts.get(r.image) ?? 0) > 2) delete r.image;
    if (r.image) images += 1;
  }
  return { looked: venueLooked, filled, images, pages: targets.length, tokens: { input, output } };
}

export type CollectorExtras = {
  /** Read these public URLs instead of the city's built-in sources (e.g. https://t.me/s/channel). */
  urls?: string[];
  /** A chat export (WhatsApp/Telegram .txt). The most recent part is read. */
  chatText?: string;
  chatLabel?: string;
  /** Epoch ms by which collectCity must return (scheduled runs have a hard time limit). */
  deadline?: number;
};

const MAX_CHAT_CHARS = 60_000;

export async function collectCity(city: CollectorCity, apiKey: string, extras: CollectorExtras = {}) {
  const reports: SourceReport[] = [];
  const all: ImportEventInput[] = [];
  const urls = extras.urls?.length || extras.chatText ? (extras.urls ?? []) : city.sources;
  const timeLeft = () => (extras.deadline ? extras.deadline - Date.now() : Infinity);
  const callTimeout = (max: number) => Math.max(5_000, Math.min(max, timeLeft()));

  if (extras.chatText?.trim()) {
    const label = extras.chatLabel?.trim() || "chat export";
    const report: SourceReport = { url: label, ok: false, status: null, found: 0 };
    reports.push(report);
    try {
      // Keep the most recent messages (exports are oldest first).
      const text = extras.chatText.slice(-MAX_CHAT_CHARS);
      const { events, tokens } = await extractAll(apiKey, city, label, text, true, callTimeout(50_000));
      report.tokens = tokens;
      const rows = events.map((e) => toImportRow(e, city, "")).filter((r): r is ImportEventInput => Boolean(r));
      report.found = rows.length;
      report.ok = true;
      all.push(...rows);
    } catch (e) {
      report.error = e instanceof Error ? e.message : String(e);
    }
  }

  await Promise.all(
    urls.map(async (url) => {
      const report: SourceReport = { url, ok: false, status: null, found: 0 };
      reports.push(report);
      try {
        const page = await fetchPage(url, callTimeout(15_000));
        report.status = page.status;
        if (!page.ok) {
          report.error = `HTTP ${page.status}`;
          return;
        }
        const text = htmlToText(page.html, url);
        report.chars = text.length;
        if (text.length < 200) {
          report.error = "Page has no readable text (built by JavaScript?)";
          return;
        }
        const { events, tokens, parts, failedParts, cutParts } = await extractAll(apiKey, city, url, text, false, callTimeout(50_000));
        if (failedParts || cutParts) report.error = `${failedParts + cutParts} of ${parts} parts incomplete`;
        report.tokens = tokens;
        const rows = events.map((e) => toImportRow(e, city, url)).filter((r): r is ImportEventInput => Boolean(r));
        report.found = rows.length;
        report.ok = true;
        all.push(...rows);
      } catch (e) {
        report.error = e instanceof Error ? e.message : String(e);
      }
    })
  );

  // Merge duplicates across sources: keep the earliest date, fill missing details from the other copy.
  const merged: ImportEventInput[] = [];
  for (const row of all.sort((a, b) => a.date.localeCompare(b.date))) {
    const existing = merged.find((m) => slotKey(m) === slotKey(row) && similarTitles(m.title, row.title));
    if (!existing) {
      merged.push(row);
      continue;
    }
    if (existing.venue === TBA_VENUE && row.venue !== TBA_VENUE) existing.venue = row.venue;
    if (!existing.address && row.address) existing.address = row.address;
    if (!existing.end && row.end) existing.end = row.end;
    if (!existing.organizer && row.organizer) existing.organizer = row.organizer;
  }
  // Each event's own page: flyer image, and the venue when the listing didn't show one.
  // Skipped when a scheduled run is close to its time limit.
  const lookup = timeLeft() > 15_000 ? await enrichFromEventPages(apiKey, merged, new Set(urls), timeLeft) : { looked: 0, filled: 0, images: 0, pages: 0, tokens: { input: 0, output: 0 } };
  if (lookup.pages > 0) {
    reports.push({
      url: `event pages: ${lookup.images} flyers found · venues ${lookup.filled} of ${lookup.looked} found an address`,
      ok: true,
      status: null,
      found: 0,
      tokens: lookup.tokens,
    });
  }
  return { rows: merged, reports };
}
