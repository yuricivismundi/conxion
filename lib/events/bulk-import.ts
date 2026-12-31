// Admin bulk import of public events (e.g. curated from Tallinn Telegram/FB posts).
// Input: a JSON array, or tab-separated rows with a header (paste from Google Sheets).
// Fields: title, date (YYYY-MM-DD), start (HH:MM), end (HH:MM, optional), end_date (YYYY-MM-DD, optional,
//         for multi-day festivals), venue, address, city, country, type, styles (comma separated),
//         description, link, image, organizer, timezone (optional IANA name; otherwise from the country),
//         repeat ("weekly" or "biweekly": import one date and it stays listed 8 weeks ahead)

import { eventCoverTimeZone } from "@/lib/events/generated-cover";

export const IMPORT_EVENT_TYPES = ["Social", "Workshop", "Festival", "Masterclass", "Competition"] as const;
export type ImportEventType = (typeof IMPORT_EVENT_TYPES)[number];

export const IMPORT_DEFAULTS = { city: "Tallinn", country: "Estonia", timeZone: "Europe/Tallinn" } as const;
const MIN_DESCRIPTION = 32;
const MAX_DESCRIPTION = 1600;

export type ImportEventInput = {
  title: string;
  date: string;
  start: string;
  end?: string;
  /** Last day of a multi-day event (festival). Without it the event ends on `date` (or after midnight). */
  end_date?: string;
  /** IANA time zone for date/start/end. Defaults to the country's zone, then Europe/Tallinn. */
  timezone?: string;
  /** "weekly" or "biweekly": a repeating social. Import one date; the daily job keeps 8 weeks listed. */
  repeat?: string;
  venue: string;
  address?: string;
  city?: string;
  country?: string;
  type?: string;
  styles?: string[] | string;
  description?: string;
  link?: string;
  /** Who runs the event (studio, promoter, DJ). Shown as "Organized by". */
  organizer?: string;
  /** Flyer: a filename from the Telegram export's photos folder, or an https URL. */
  image?: string;
  /** Set by the import page after uploading the flyer. */
  cover_url?: string;
  /** Set by the collector: this event is already on ConXion; importing only gives it this flyer. */
  update_id?: string;
  /** Set by the admin review list (weekly collector); never sent to the server. */
  queue_id?: string;
};

export type ImportEventRow = {
  title: string;
  startsAt: string;
  endsAt: string;
  venueName: string;
  venueAddress: string;
  city: string;
  country: string;
  eventType: ImportEventType;
  styles: string[];
  description: string;
  link: string | null;
  coverUrl: string | null;
  organizerName: string | null;
  repeat: "weekly" | "biweekly" | null;
  timeZone: string;
};

export type ParsedImportRow = { index: number; row: ImportEventRow | null; errors: string[]; source: ImportEventInput };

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

/** Local wall-clock time in `timeZone` → UTC ISO string. */
export function zonedToUtcIso(date: string, time: string, timeZone: string): string | null {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date.trim());
  const tm = /^(\d{1,2})[:.](\d{2})$/.exec(time.trim());
  if (!dm || !tm) return null;
  const guess = Date.UTC(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3]), Number(tm[1]), Number(tm[2]));
  if (!Number.isFinite(guess)) return null;
  let utc = guess - tzOffsetMs(guess, timeZone);
  const second = guess - tzOffsetMs(utc, timeZone);
  if (second !== utc) utc = second;
  return new Date(utc).toISOString();
}

function normalizeType(raw: string | undefined): ImportEventType {
  const v = (raw ?? "").trim().toLowerCase();
  if (["festival", "congress", "marathon"].includes(v)) return "Festival";
  if (["workshop", "class", "classes", "training", "bootcamp"].includes(v)) return "Workshop";
  if (v === "masterclass") return "Masterclass";
  if (["competition", "contest"].includes(v)) return "Competition";
  return "Social";
}

/** Text a model or a source writes instead of leaving a field empty: "<UNKNOWN>", "N/A", "TBA", "-"... */
export function isPlaceholderText(value: unknown): boolean {
  const t = typeof value === "string" ? value.trim() : "";
  return /^<?\s*(unknown|n\/?a|tba|tbd|none|null|undefined|-+|\?+)\s*>?$/i.test(t);
}

/** Shown when the venue isn't known yet (same text the collector uses). */
export const VENUE_TBA = "Venue to be announced";

function normalizeRepeat(raw: string | undefined): "weekly" | "biweekly" | null {
  const v = (raw ?? "").trim().toLowerCase();
  if (["weekly", "every week", "week"].includes(v)) return "weekly";
  if (["biweekly", "every 2 weeks", "every two weeks", "fortnightly"].includes(v)) return "biweekly";
  return null;
}

function normalizeStyles(raw: ImportEventInput["styles"]): string[] {
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(/[,;/]/) : [];
  return Array.from(new Set(list.map((s) => String(s).trim().toLowerCase()).filter(Boolean))).slice(0, 12);
}

function safeUrl(raw: string | undefined): string | null {
  const v = (raw ?? "").trim();
  if (!v) return null;
  try {
    const u = new URL(v);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
}

export function normalizeImportRow(input: ImportEventInput, index: number): ParsedImportRow {
  const errors: string[] = [];
  const title = (input.title ?? "").trim().slice(0, 120);
  // A placeholder venue ("<UNKNOWN>") showed as-is on the landing page; say it plainly instead.
  const rawVenue = (input.venue ?? "").trim();
  const venueName = isPlaceholderText(rawVenue) ? VENUE_TBA : rawVenue;
  const date = (input.date ?? "").trim();
  const start = (input.start ?? "").trim();
  const eventType = normalizeType(input.type);
  if (!title) errors.push("title missing");
  if (!venueName) errors.push("venue missing");

  const country = (input.country ?? "").trim() || IMPORT_DEFAULTS.country;
  const timeZone = (input.timezone ?? "").trim() || eventCoverTimeZone(country) || IMPORT_DEFAULTS.timeZone;
  let timeZoneValid = true;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
  } catch {
    timeZoneValid = false;
    errors.push(`unknown timezone "${timeZone}"`);
  }

  const startsAt = timeZoneValid ? zonedToUtcIso(date, start, timeZone) : null;
  if (timeZoneValid && !startsAt) errors.push("date/start invalid (use YYYY-MM-DD and HH:MM)");

  let endsAt: string | null = null;
  if (startsAt) {
    const end = (input.end ?? "").trim();
    const endDate = (input.end_date ?? "").trim();
    endsAt = end || endDate ? zonedToUtcIso(endDate || date, end || "23:59", timeZone) : null;
    if ((end || endDate) && !endsAt) errors.push(endDate ? "end_date invalid (use YYYY-MM-DD)" : "end invalid (use HH:MM)");
    if (endsAt && Date.parse(endsAt) <= Date.parse(startsAt)) {
      endsAt = new Date(Date.parse(endsAt) + 24 * 60 * 60 * 1000).toISOString(); // ends after midnight
    }
    if (!endsAt) {
      const hours = eventType === "Social" ? 4 : eventType === "Festival" ? 8 : 2;
      endsAt = new Date(Date.parse(startsAt) + hours * 60 * 60 * 1000).toISOString();
    }
    if (Date.parse(endsAt) < Date.now()) errors.push("already in the past");
  }

  const link = safeUrl(input.link);
  if (input.link && !link) errors.push("link is not a valid http(s) URL");

  let description = (input.description ?? "").trim();
  const footer = link
    ? `Listed by ConXion from public info. Details may change: check the original post (${link}). Organizer? Message us to manage or remove this event.`
    : "Listed by ConXion from public info. Details may change. Organizer? Message us to manage or remove this event.";
  description = description ? `${description}\n\n${footer}` : footer;
  if (description.length < MIN_DESCRIPTION) description = `${description} ${title}`.trim();
  description = description.slice(0, MAX_DESCRIPTION);

  if (errors.length > 0 || !startsAt || !endsAt) return { index, row: null, errors, source: input };
  return {
    index,
    errors,
    source: input,
    row: {
      title,
      startsAt,
      endsAt,
      venueName,
      venueAddress: isPlaceholderText(input.address) ? "" : (input.address ?? "").trim(),
      city: (input.city ?? "").trim() || IMPORT_DEFAULTS.city,
      country,
      eventType,
      styles: normalizeStyles(input.styles),
      description,
      link,
      organizerName: isPlaceholderText(input.organizer) ? null : (input.organizer ?? "").trim().slice(0, 80) || null,
      repeat: normalizeRepeat(input.repeat),
      timeZone,
      coverUrl: safeUrl(input.cover_url) ?? (/^https?:\/\//i.test((input.image ?? "").trim()) ? safeUrl(input.image) : null),
    },
  };
}

/** Parse pasted text: JSON array, or tab-separated with a header row. */
export function parseImportText(text: string): { rows: ParsedImportRow[]; error: string | null } {
  const trimmed = text.trim();
  if (!trimmed) return { rows: [], error: null };
  let inputs: ImportEventInput[] = [];
  if (trimmed.startsWith("[")) {
    try {
      const data = JSON.parse(trimmed) as unknown;
      if (!Array.isArray(data)) return { rows: [], error: "JSON must be an array of events." };
      inputs = data.filter((d) => d && typeof d === "object") as ImportEventInput[];
    } catch (e) {
      return { rows: [], error: `Invalid JSON: ${e instanceof Error ? e.message : "parse error"}` };
    }
  } else {
    const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
    const header = lines[0].split("\t").map((h) => h.trim().toLowerCase());
    if (!header.includes("title") || !header.includes("date")) {
      return { rows: [], error: "Paste a JSON array, or tab-separated rows with a header (title, date, start, end, venue, ...)." };
    }
    inputs = lines.slice(1).map((line) => {
      const cells = line.split("\t");
      const obj: Record<string, string> = {};
      header.forEach((h, i) => (obj[h] = (cells[i] ?? "").trim()));
      return obj as unknown as ImportEventInput;
    });
  }
  if (inputs.length > 100) return { rows: [], error: "Max 100 events per import." };
  return { rows: inputs.map((input, i) => normalizeImportRow(input, i)), error: null };
}
