import { NextResponse } from "next/server";
import { getSupabaseServiceClient } from "@/lib/supabase/service-role";
import { getBearerToken, getSupabaseUserClient } from "@/lib/supabase/user-server-client";
import { isResendConfigured, sendResendEmail } from "@/lib/email/resend";
import { alignYearWithWeekday, shiftYear } from "@/lib/events/flyer-date";

export const runtime = "nodejs";
export const maxDuration = 30;

/**
 * Flyer → event fields, read by Claude (vision). Costs under half a cent per flyer.
 * Guards: per-member daily cap, global daily cap, admin email when the global cap is close or hit.
 * Set a monthly spend limit in the Anthropic console too: that's the hard stop.
 */
const PER_USER_DAILY = Number(process.env.FLYER_AI_DAILY_PER_USER ?? 8);
const GLOBAL_DAILY = Number(process.env.FLYER_AI_DAILY_GLOBAL ?? 150);
const MODEL = process.env.ANTHROPIC_FLYER_MODEL?.trim() || "claude-haiku-4-5";
const MAX_IMAGE_BASE64 = 3_000_000; // ~2.2 MB image; the app sends ~1024px JPEGs (~150 KB)

const EVENT_TYPES = ["Social", "Workshop", "Festival", "Masterclass", "Competition"] as const;

const TOOL = {
  name: "event_from_flyer",
  description: "Return the dance event details printed on the flyer. Leave a field empty when the flyer doesn't say it. Never invent.",
  input_schema: {
    type: "object",
    properties: {
      is_event_flyer: { type: "boolean", description: "false if the image is not an event flyer/poster" },
      title: { type: "string", description: "Event name as on the flyer, max 80 chars, no date in it" },
      event_type: { type: "string", enum: [...EVENT_TYPES] },
      styles: { type: "array", items: { type: "string" }, description: "Dance styles, lowercase: salsa, bachata, kizomba, zouk, tango, west coast swing…" },
      date: { type: "string", description: "First date, YYYY-MM-DD. If the year is missing, the next upcoming one." },
      end_date: { type: "string", description: "Last date for multi-day events (festivals), YYYY-MM-DD, else empty" },
      year_printed: { type: "boolean", description: "true only if the year is printed on the flyer" },
      weekday: { type: "string", description: "Weekday printed next to the first date, in English (e.g. Sunday), else empty" },
      start_time: { type: "string", description: "HH:MM 24h, empty if not printed" },
      end_time: { type: "string", description: "HH:MM 24h, empty if not printed (can be after midnight)" },
      repeat: { type: "string", enum: ["none", "weekly", "biweekly"], description: "weekly if it says every Friday / weekly / each Thursday etc." },
      venue_name: { type: "string" },
      venue_address: { type: "string", description: "Street address if printed" },
      city: { type: "string", description: "The city or town, not a neighbourhood or district: 'Providencia · Guadalajara' → Guadalajara" },
      country: { type: "string", description: "English country name, e.g. Estonia" },
      price_text: { type: "string", description: "Entry prices as printed, e.g. '10€ / 8€ students'" },
      description: {
        type: "string",
        description: "2–4 short sentences for the event page, only from what the flyer says (program, workshops, DJs, dress code, prices). Plain text, no emojis spam.",
      },
      links: {
        type: "array",
        items: {
          type: "object",
          properties: { label: { type: "string" }, url: { type: "string" } },
          required: ["label", "url"],
        },
        description: "Websites, Instagram (@handle → https://instagram.com/handle), Facebook, ticket links printed on the flyer",
      },
    },
    required: ["is_event_flyer", "title", "event_type", "styles", "date", "start_time", "end_time", "repeat", "venue_name", "city", "country", "description", "links"],
  },
} as const;

function todayUtc() {
  return new Date().toISOString().slice(0, 10);
}

async function alertAdminOnce(subject: string, body: string) {
  const to = (process.env.BETA_FEEDBACK_EMAIL || process.env.RESEND_REPLY_TO || "").trim();
  if (!to || !isResendConfigured()) return;
  await sendResendEmail({
    to,
    subject,
    html: `<p>${body}</p>`,
    text: body,
    idempotencyKey: `flyer-ai-alert-${todayUtc()}-${subject.slice(0, 40)}`,
  }).catch(() => null);
}

export async function POST(req: Request) {
  try {
    const token = getBearerToken(req);
    if (!token) return NextResponse.json({ ok: false, error: "Sign in to read a flyer." }, { status: 401 });
    const supabase = getSupabaseUserClient(token);
    const { data: authData } = await supabase.auth.getUser(token);
    const userId = authData.user?.id;
    if (!userId) return NextResponse.json({ ok: false, error: "Sign in to read a flyer." }, { status: 401 });

    const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
    if (!apiKey) {
      return NextResponse.json({ ok: false, error: "Flyer reading isn't switched on yet. Fill the form by hand." }, { status: 503 });
    }

    const body = (await req.json().catch(() => null)) as { image?: unknown; mediaType?: unknown; city?: unknown; country?: unknown } | null;
    const image = typeof body?.image === "string" ? body.image.replace(/^data:[^,]+,/, "") : "";
    const mediaType = body?.mediaType === "image/png" || body?.mediaType === "image/webp" ? body.mediaType : "image/jpeg";
    if (!image || image.length > MAX_IMAGE_BASE64) {
      return NextResponse.json({ ok: false, error: "Upload a JPG or PNG flyer under 2 MB." }, { status: 400 });
    }

    // ---- Cost guards
    const service = getSupabaseServiceClient();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const usage = (service as any).from("ai_usage");
    const dayStart = `${todayUtc()}T00:00:00Z`;
    const { data: adminRow } = await service.from("admins").select("user_id").eq("user_id", userId).maybeSingle();
    const isAdmin = Boolean(adminRow);
    const [mine, all] = await Promise.all([
      usage.select("id", { count: "exact", head: true }).eq("feature", "flyer").eq("user_id", userId).gte("created_at", dayStart),
      usage.select("id", { count: "exact", head: true }).eq("feature", "flyer").gte("created_at", dayStart),
    ]);
    if (mine.error || all.error) {
      // Usage log missing (SQL not run): fail closed so nothing runs unguarded.
      return NextResponse.json({ ok: false, error: "Flyer reading isn't switched on yet. Fill the form by hand." }, { status: 503 });
    }
    const mineCount = mine.count ?? 0;
    const allCount = all.count ?? 0;
    if (!isAdmin && mineCount >= PER_USER_DAILY) {
      return NextResponse.json(
        { ok: false, error: `You've read ${PER_USER_DAILY} flyers today. Fill this one by hand, or try again tomorrow.` },
        { status: 429 }
      );
    }
    if (allCount >= GLOBAL_DAILY) {
      await alertAdminOnce("ConXion: flyer reading hit today's cap", `Flyer reading reached ${GLOBAL_DAILY} reads today and is paused until midnight UTC.`);
      return NextResponse.json({ ok: false, error: "Flyer reading is busy today. Fill the form by hand." }, { status: 429 });
    }
    if (allCount + 1 >= Math.floor(GLOBAL_DAILY * 0.8)) {
      await alertAdminOnce("ConXion: flyer reading at 80% of today's cap", `${allCount + 1} of ${GLOBAL_DAILY} flyer reads used today.`);
    }

    const cityHint = typeof body?.city === "string" ? body.city.slice(0, 60) : "";
    const countryHint = typeof body?.country === "string" ? body.country.slice(0, 60) : "";
    const prompt = [
      `Today is ${todayUtc()}.`,
      cityHint || countryHint ? `The organiser is based in ${[cityHint, countryHint].filter(Boolean).join(", ")} (use only if the flyer doesn't say).` : "",
      "Read this dance event flyer and call event_from_flyer. Times in 24h. Don't guess what isn't printed.",
      "If the year isn't printed, use the next upcoming date on or after today. Leave unknown fields as empty strings: never write UNKNOWN, N/A or TBA.",
      "If the flyer is a ticket promotion (e.g. a pass discount valid until a date), the event date is the event's own date, not the promotion's.",
    ]
      .filter(Boolean)
      .join("\n");

    const aiRes = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 1000,
        tools: [TOOL],
        tool_choice: { type: "tool", name: TOOL.name },
        messages: [
          {
            role: "user",
            content: [
              { type: "image", source: { type: "base64", media_type: mediaType, data: image } },
              { type: "text", text: prompt },
            ],
          },
        ],
      }),
    });
    const aiJson = (await aiRes.json().catch(() => null)) as {
      content?: Array<{ type: string; input?: Record<string, unknown> }>;
      usage?: { input_tokens?: number; output_tokens?: number };
      error?: { message?: string };
    } | null;

    await usage
      .insert({
        user_id: userId,
        feature: "flyer",
        ok: aiRes.ok,
        input_tokens: aiJson?.usage?.input_tokens ?? null,
        output_tokens: aiJson?.usage?.output_tokens ?? null,
      })
      .then(() => null, () => null);

    if (!aiRes.ok) {
      console.error("[flyer-extract]", aiRes.status, aiJson?.error?.message);
      return NextResponse.json({ ok: false, error: "Couldn't read this flyer. Fill the form by hand." }, { status: 502 });
    }
    const fields = aiJson?.content?.find((c) => c.type === "tool_use")?.input ?? null;
    if (!fields) return NextResponse.json({ ok: false, error: "Couldn't read this flyer. Fill the form by hand." }, { status: 502 });
    // No year on the flyer: the printed weekday tells which year ("Domingo 27 de diciembre" is 2026, not 2027).
    if (fields.year_printed !== true && typeof fields.date === "string" && typeof fields.weekday === "string") {
      const aligned = alignYearWithWeekday(fields.date, fields.weekday);
      if (aligned !== fields.date) {
        if (typeof fields.end_date === "string" && fields.end_date) fields.end_date = shiftYear(fields.end_date, fields.date, aligned);
        fields.date = aligned;
      }
    }
    if (fields.is_event_flyer === false) {
      return NextResponse.json({ ok: false, error: "This doesn't look like an event flyer." }, { status: 422 });
    }
    return NextResponse.json({ ok: true, fields, remainingToday: isAdmin ? null : Math.max(0, PER_USER_DAILY - mineCount - 1) });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "Server error" }, { status: 500 });
  }
}
