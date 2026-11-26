// Shared by the generated event cover route and the event model (client-safe: no Node imports).

type Accent = { from: string; to: string; text: string };

const BRAND: Accent = { from: "#0df2f2", to: "#d946ef", text: "#7df9f9" };

const STYLE_ACCENTS: Array<[RegExp, Accent]> = [
  [/bachata/i, { from: "#e040fb", to: "#7c3aed", text: "#f5a8ff" }],
  [/salsa|mambo|timba|rueda/i, { from: "#fb923c", to: "#e11d48", text: "#fdba74" }],
  [/kizomba|urban\s*kiz|semba|tarraxa/i, { from: "#8b5cf6", to: "#2563eb", text: "#c4b5fd" }],
  [/zouk/i, { from: "#14b8a6", to: "#0ea5e9", text: "#5eead4" }],
  [/tango/i, { from: "#ef4444", to: "#7f1d1d", text: "#fca5a5" }],
  [/swing|lindy|west\s*coast|wcs/i, { from: "#facc15", to: "#f97316", text: "#fde68a" }],
];

export function eventCoverAccent(style: string | null | undefined): Accent {
  const value = style ?? "";
  for (const [pattern, accent] of STYLE_ACCENTS) {
    if (pattern.test(value)) return accent;
  }
  return BRAND;
}

const COUNTRY_TIME_ZONES: Record<string, string> = {
  estonia: "Europe/Tallinn",
  latvia: "Europe/Riga",
  lithuania: "Europe/Vilnius",
  finland: "Europe/Helsinki",
  sweden: "Europe/Stockholm",
  norway: "Europe/Oslo",
  denmark: "Europe/Copenhagen",
  poland: "Europe/Warsaw",
  germany: "Europe/Berlin",
  netherlands: "Europe/Amsterdam",
  belgium: "Europe/Brussels",
  france: "Europe/Paris",
  spain: "Europe/Madrid",
  italy: "Europe/Rome",
  portugal: "Europe/Lisbon",
  "united kingdom": "Europe/London",
  uk: "Europe/London",
  ireland: "Europe/Dublin",
  austria: "Europe/Vienna",
  switzerland: "Europe/Zurich",
  "czech republic": "Europe/Prague",
  czechia: "Europe/Prague",
  greece: "Europe/Athens",
  ukraine: "Europe/Kyiv",
  mexico: "America/Mexico_City",
};

/** Time zone for single-zone countries; null when unknown (the cover then shows the date only). */
export function eventCoverTimeZone(country: string | null | undefined): string | null {
  return COUNTRY_TIME_ZONES[(country ?? "").trim().toLowerCase()] ?? null;
}

function shortHash(value: string) {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) hash = (hash * 31 + value.charCodeAt(i)) >>> 0;
  return hash.toString(36);
}

/** URL of the generated cover. The last segment changes when what's printed on it changes. */
export function generatedEventCoverPath(event: {
  id: string;
  title?: string | null;
  startsAt?: string | null;
  venueName?: string | null;
  city?: string | null;
  country?: string | null;
  styles?: string[] | null;
  eventType?: string | null;
}) {
  const version = shortHash(
    [event.title, event.startsAt, event.venueName, event.city, event.country, (event.styles ?? []).join(","), event.eventType, "v1"].join("|")
  );
  return `/api/events/${encodeURIComponent(event.id)}/cover/${version}`;
}
