import { unstable_cache } from "next/cache";
import { isEventDiscoverable } from "@/lib/events/access";
import { isPlaceholderText, VENUE_TBA } from "@/lib/events/bulk-import";
import { mapEventRows } from "@/lib/events/model";
import { TONIGHT_WINDOW_DAYS, type TonightSource } from "@/lib/events/tonight";
import { getSupabaseServiceClient } from "@/lib/supabase/service-role";

// Same list for every visitor, so it's read from the database at most once every 5 minutes.
// Throws on a database error: a failed read must not be remembered as "no events".
const readUpcoming = unstable_cache(
  async (): Promise<TonightSource[]> => {
    const now = new Date();
    const { data, error } = await getSupabaseServiceClient()
      .from("events")
      .select("*")
      .eq("status", "published")
      .gte("ends_at", now.toISOString())
      .lte("starts_at", new Date(now.getTime() + TONIGHT_WINDOW_DAYS * 86_400_000).toISOString())
      .order("starts_at", { ascending: true })
      .limit(500);
    if (error) throw new Error(error.message);
    return mapEventRows((data ?? []) as unknown[])
      .filter((event) => isEventDiscoverable(event.accessType) && !event.hiddenByAdmin)
      .map((event) => ({
        id: event.id,
        title: event.title,
        city: event.city,
        country: event.country,
        // "Venue to be announced" or a model's "<UNKNOWN>": the landing shows the city instead.
        venue: event.venueName && event.venueName !== VENUE_TBA && !isPlaceholderText(event.venueName) ? event.venueName : null,
        startsAt: event.startsAt,
        endsAt: event.endsAt,
      }));
  },
  ["landing-tonight"],
  { revalidate: 300 }
);

export async function loadUpcomingEvents(): Promise<TonightSource[]> {
  try {
    return await readUpcoming();
  } catch {
    return [];
  }
}
