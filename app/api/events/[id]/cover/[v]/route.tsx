// Generated cover for events that have no flyer: the event's own title, dance style, day, time and
// venue on a ConXion card, coloured by style. Used automatically by pickEventFallbackHeroUrl.
// The [v] segment is only a cache key (changes when the title/time/venue change).

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { getSupabaseServiceClient } from "@/lib/supabase/service-role";
import { eventCoverAccent, eventCoverTimeZone } from "@/lib/events/generated-cover";

export const runtime = "nodejs";

const WIDTH = 1200;
const HEIGHT = 630;

type EventRow = {
  title?: string | null;
  starts_at?: string | null;
  venue_name?: string | null;
  city?: string | null;
  country?: string | null;
  styles?: unknown;
  event_type?: string | null;
  status?: string | null;
  hidden_by_admin?: boolean | null;
};

let fontsPromise: Promise<{ name: string; data: Buffer; weight: 500 | 800; style: "normal" }[]> | null = null;
function loadFonts() {
  if (!fontsPromise) {
    const dir = join(process.cwd(), "lib", "fonts");
    fontsPromise = Promise.all([
      readFile(join(dir, "inter-latin-500-normal.woff")),
      readFile(join(dir, "inter-latin-ext-500-normal.woff")),
      readFile(join(dir, "inter-latin-800-normal.woff")),
      readFile(join(dir, "inter-latin-ext-800-normal.woff")),
    ]).then(([r1, r2, b1, b2]) => [
      { name: "Inter", data: r1, weight: 500, style: "normal" },
      { name: "Inter", data: r2, weight: 500, style: "normal" },
      { name: "Inter", data: b1, weight: 800, style: "normal" },
      { name: "Inter", data: b2, weight: 800, style: "normal" },
    ]);
  }
  return fontsPromise;
}

function parseStyles(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === "string" && v.trim() !== "");
  if (typeof value === "string" && value.trim()) return value.split(/[,/]/).map((v) => v.trim()).filter(Boolean);
  return [];
}

function formatWhen(startsAt: string | null | undefined, country: string | null | undefined) {
  if (!startsAt) return "";
  const date = new Date(startsAt);
  if (Number.isNaN(date.getTime())) return "";
  const timeZone = eventCoverTimeZone(country);
  const day = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: timeZone ?? "UTC" })
    .format(date)
    .replace(",", "");
  if (!timeZone) return day.toUpperCase();
  const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone }).format(date);
  return `${day.toUpperCase()} · ${time}`;
}

function titleSize(title: string) {
  if (title.length <= 18) return 96;
  if (title.length <= 30) return 80;
  if (title.length <= 46) return 64;
  return 54;
}

export async function GET(_req: Request, ctx: { params: Promise<{ id: string; v: string }> }) {
  const { id } = await ctx.params;
  let row: EventRow | null = null;
  try {
    const service = getSupabaseServiceClient() as unknown as {
      from: (t: string) => { select: (c: string) => { eq: (k: string, v: string) => { maybeSingle: () => Promise<{ data: EventRow | null }> } } };
    };
    const res = await service
      .from("events")
      .select("title,starts_at,venue_name,city,country,styles,event_type,status,hidden_by_admin")
      .eq("id", id)
      .maybeSingle();
    row = res.data;
  } catch {
    row = null;
  }
  const visible = Boolean(row && row.status !== "draft" && !row.hidden_by_admin);

  const title = (visible ? row?.title : null)?.trim() || "Dance event";
  // Lead with the style the title leads with ("Salsa & Kiz Tuesdays" is a salsa night first).
  const lowerTitle = title.toLowerCase();
  const styleRank = (value: string) => {
    const word = value.toLowerCase().slice(0, 4);
    const at = word ? lowerTitle.indexOf(word) : -1;
    return at === -1 ? Number.MAX_SAFE_INTEGER : at;
  };
  const styles = (visible ? parseStyles(row?.styles) : []).sort((a, b) => styleRank(a) - styleRank(b));
  const style = styles[0] ?? "";
  const accent = eventCoverAccent(style);
  const kind = (visible ? row?.event_type : null)?.trim() || "";
  const tag = [styles.slice(0, 2).join(" & "), kind].filter(Boolean).join(" · ").toUpperCase() || "DANCE EVENT";
  const when = visible ? formatWhen(row?.starts_at, row?.country) : "";
  const venue = (visible ? row?.venue_name : null)?.trim() || "";
  const city = (visible ? row?.city : null)?.trim() || "";
  const showVenue = venue && !title.toLowerCase().includes(venue.toLowerCase());
  const showCity = city && !(showVenue && venue.toLowerCase().includes(city.toLowerCase()));
  const place = [showVenue ? venue : "", showCity ? city : ""].filter(Boolean).join(", ");
  const bigWord = (style || "dance").toUpperCase();

  const fonts = await loadFonts();
  const image = new ImageResponse(
    (
      <div
        style={{
          width: WIDTH,
          height: HEIGHT,
          display: "flex",
          position: "relative",
          overflow: "hidden",
          backgroundColor: "#0b0d12",
          fontFamily: "Inter",
          color: "#ffffff",
        }}
      >
        <div
          style={{
            position: "absolute",
            top: -260,
            right: -200,
            width: 820,
            height: 820,
            borderRadius: 820,
            backgroundImage: `radial-gradient(circle, ${accent.from}66 0%, ${accent.from}00 70%)`,
            display: "flex",
          }}
        />
        <div
          style={{
            position: "absolute",
            bottom: -320,
            left: -160,
            width: 760,
            height: 760,
            borderRadius: 760,
            backgroundImage: `radial-gradient(circle, ${accent.to}55 0%, ${accent.to}00 70%)`,
            display: "flex",
          }}
        />
        <div
          style={{
            position: "absolute",
            right: -24,
            bottom: -70,
            fontSize: 250,
            fontWeight: 800,
            letterSpacing: -10,
            color: accent.from,
            opacity: 0.12,
            display: "flex",
          }}
        >
          {bigWord}
        </div>
        <div
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            bottom: 0,
            width: 14,
            backgroundImage: `linear-gradient(180deg, ${accent.from}, ${accent.to})`,
            display: "flex",
          }}
        />
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
            padding: "0 96px",
            width: "100%",
            height: "100%",
          }}
        >
          <div style={{ display: "flex" }}>
            <div
              style={{
                display: "flex",
                padding: "10px 20px",
                borderRadius: 999,
                border: `2px solid ${accent.from}88`,
                backgroundColor: `${accent.from}22`,
                color: accent.text,
                fontSize: 24,
                fontWeight: 800,
                letterSpacing: 3,
              }}
            >
              {tag}
            </div>
          </div>
          <div
            style={{
              display: "flex",
              marginTop: 28,
              fontSize: titleSize(title),
              fontWeight: 800,
              lineHeight: 1.04,
              letterSpacing: -2,
              maxWidth: 1000,
            }}
          >
            {title}
          </div>
          {when ? (
            <div style={{ display: "flex", marginTop: 30, fontSize: 38, fontWeight: 800, color: accent.text, letterSpacing: 1 }}>{when}</div>
          ) : null}
          {place ? (
            <div style={{ display: "flex", marginTop: 12, fontSize: 32, fontWeight: 500, color: "#cbd5e1" }}>{place}</div>
          ) : null}
        </div>
        <div
          style={{
            position: "absolute",
            left: 96,
            bottom: 40,
            display: "flex",
            fontSize: 22,
            fontWeight: 800,
            letterSpacing: 6,
            color: "#ffffff",
            opacity: 0.55,
          }}
        >
          CONXION
        </div>
      </div>
    ),
    { width: WIDTH, height: HEIGHT, fonts }
  );
  image.headers.set("Cache-Control", "public, max-age=86400, s-maxage=604800, stale-while-revalidate=604800");
  return image;
}
