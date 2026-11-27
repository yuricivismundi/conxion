import type { Metadata } from "next";
import { createClient } from "@supabase/supabase-js";
import { generatedEventCoverPath } from "@/lib/events/generated-cover";

type Props = { params: Promise<{ id: string }>; children: React.ReactNode };

async function fetchEventMeta(id: string) {
  try {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !key) return null;
    const client = createClient(url, key);
    const { data } = await client
      .from("events")
      .select("title, description, cover_url, cover_status, city, country, starts_at, venue_name, styles, event_type")
      .eq("id", id)
      .maybeSingle();
    return data as {
      title: string;
      description?: string;
      cover_url?: string | null;
      cover_status?: string | null;
      city?: string;
      country?: string;
      starts_at?: string;
      venue_name?: string | null;
      styles?: string[] | null;
      event_type?: string | null;
    } | null;
  } catch {
    return null;
  }
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const event = await fetchEventMeta(id);
  if (!event) return { title: "Event — ConXion" };

  const location = [event.city, event.country].filter(Boolean).join(", ");
  const description = event.description
    ? event.description.slice(0, 160)
    : location
      ? `${event.title} in ${location}`
      : event.title;

  // Link previews (WhatsApp, Telegram, Instagram DMs): the flyer, or the generated ConXion cover.
  const imageUrl =
    event.cover_url && event.cover_status !== "rejected"
      ? event.cover_url
      : generatedEventCoverPath({
          id,
          title: event.title,
          startsAt: event.starts_at,
          venueName: event.venue_name,
          city: event.city,
          country: event.country,
          styles: event.styles,
          eventType: event.event_type,
        });
  const images = [{ url: imageUrl, width: 1200, height: 630, alt: event.title }];

  return {
    title: `${event.title} — ConXion`,
    description,
    openGraph: {
      title: event.title,
      description,
      images,
      type: "website",
    },
    twitter: {
      card: images.length ? "summary_large_image" : "summary",
      title: event.title,
      description,
      images: images.map((i) => i.url),
    },
  };
}

export default function EventLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
