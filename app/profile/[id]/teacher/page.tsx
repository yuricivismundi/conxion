import { redirect } from "next/navigation";
import { eventCoverTimeZone } from "@/lib/events/generated-cover";
import Link from "next/link";
import Image from "next/image";
import { createClient } from "@supabase/supabase-js";
import Nav from "@/components/Nav";
import { resolveAvatarUrl } from "@/lib/avatar-storage";
import type { Metadata } from "next";
import { canUseTeacherProfile, isTeacherProfileEligible } from "@/lib/teacher-profile/access";
import { DANCE_PAGE_NAME, dancePagePath, resolveDancePageLabel, showsTeachingSections } from "@/lib/dance-page";
import { getSupabaseServiceClient } from "@/lib/supabase/service-role";
import { readPublicAppUrl } from "@/lib/public-app-url";
import TeacherBookingCalendar from "@/components/teacher/TeacherBookingCalendar";
import TeacherHeroActions from "@/components/teacher/TeacherHeroActions";
import { isPaymentVerified } from "@/lib/verification";
import {
  normalizeTeacherInfoBlockRow,
  type TeacherInfoBlock,
} from "@/lib/teacher-info/types";
import { normalizeProfileMediaRow, sortProfileMedia } from "@/lib/profile-media/types";
import type { ProfileMediaItem } from "@/lib/profile-media/types";
import TeacherExperiencesSection from "@/components/teacher/TeacherExperiencesSection";
import TeacherOwnerActions from "@/components/teacher/TeacherOwnerActions";
import ProfileSettingsMenu from "@/components/teacher/ProfileSettingsMenu";
import ShareTeacherProfileButton from "@/components/teacher/ShareTeacherProfileButton";
import TeacherReferencesSection from "@/components/teacher/TeacherReferencesSection";
import DancePageMobileBar from "@/components/teacher/DancePageMobileBar";

// ---------------------------------------------------------------------------
// Supabase helper (public anon client — reads public data only)
// ---------------------------------------------------------------------------

function getSupabasePublicClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon) throw new Error("Missing Supabase configuration");
  return createClient(url, anon, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type TeacherProfile = {
  user_id: string;
  headline: string | null;
  bio: string | null;
  availability_summary: string | null;
  teacher_profile_enabled: boolean;
  teacher_profile_trial_started_at: string | null;
  teacher_profile_trial_ends_at: string | null;
  is_public: boolean;
  base_city: string | null;
  base_address: string | null;
  base_country: string | null;
  base_school: string | null;
  travel_available: boolean;
  languages: string[] | null;
  page_label?: string | null;
};

type UpcomingEvent = {
  id: string;
  title: string;
  event_type: string | null;
  city: string | null;
  country: string | null;
  starts_at: string;
  is_host: boolean;
};

type Competition = {
  id: string;
  event_name: string;
  city: string | null;
  country: string | null;
  style: string;
  division: string;
  role: string;
  result: string;
  year: number;
};

type RegularClass = {
  id: string;
  title: string;
  style: string | null;
  level: string | null;
  venue_name: string | null;
  city: string | null;
  country: string | null;
  weekday: number | null;
  start_time: string | null;
  duration_min: number | null;
  notes: string | null;
  position: number;
};

type EventTeaching = {
  id: string;
  event_name: string;
  role: string | null;
  city: string | null;
  country: string | null;
  start_date: string | null;
  end_date: string | null;
  notes: string | null;
};

type TeacherReference = {
  id: string;
  client_name: string;
  client_context: string | null;
  testimonial: string;
  rating: number | null;
  reference_year: number | null;
  sort_order?: number;
  verified: boolean;
};

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const WEEKDAY_SHORT = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"] as const;

// ---------------------------------------------------------------------------
// Utility helpers
// ---------------------------------------------------------------------------

function formatTime(timeStr: string | null): string {
  if (!timeStr) return "";
  const [hourStr, minuteStr] = timeStr.split(":");
  const hour = parseInt(hourStr, 10);
  const minute = minuteStr ?? "00";
  if (isNaN(hour)) return timeStr;
  // 24-hour clock, as used in Estonia and most of Europe.
  return `${String(hour).padStart(2, "0")}:${minute.slice(0, 2).padStart(2, "0")}`;
}

function formatEventDate(dateStr: string | null): string {
  if (!dateStr) return "";
  const date = new Date(dateStr);
  return date
    .toLocaleDateString("en-US", { month: "short", year: "numeric" })
    .toUpperCase();
}

// Server renders in UTC: use the event's own zone (late events in the Americas showed the next day).
function formatUpcomingDate(iso: string, country?: string | null): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date
    .toLocaleDateString("en-US", { weekday: "short", day: "numeric", month: "short", timeZone: eventCoverTimeZone(country) ?? undefined })
    .toUpperCase();
}

/**
 * Upcoming public events the member hosts or attends, plus their competition
 * history. These tables are private by RLS, so they are read with the service
 * client and only for members whose Dance Page is public.
 */
async function fetchDancePageActivity(userId: string): Promise<{ upcoming: UpcomingEvent[]; competitions: Competition[] }> {
  try {
    const service = getSupabaseServiceClient();
    const nowIso = new Date().toISOString();
    const [membersRes, hostedRes, competitionsRes] = await Promise.all([
      service
        .from("event_members")
        .select("event_id,status")
        .eq("user_id", userId)
        .in("status", ["host", "going"]),
      service
        .from("events")
        .select("*")
        .eq("host_user_id", userId)
        .gte("starts_at", nowIso),
      service
        .from("dance_competitions_user")
        .select("id,event_name,city,country,style,division,role,result,year")
        .eq("user_id", userId)
        .order("year", { ascending: false })
        .limit(30),
    ]);

    // Curated (admin-imported) events aren't the host's own events: keep them off the Dance Page.
    const hostIds = new Set<string>(
      ((hostedRes.data ?? []) as Array<{ id: string; curated?: boolean | null }>).filter((r) => r.curated !== true).map((r) => r.id)
    );
    for (const row of (membersRes.data ?? []) as Array<{ event_id: string; status: string }>) {
      if (row.status === "host") hostIds.add(row.event_id);
    }
    const eventIds = Array.from(
      new Set<string>([...hostIds, ...((membersRes.data ?? []) as Array<{ event_id: string }>).map((r) => r.event_id)])
    );

    let upcoming: UpcomingEvent[] = [];
    if (eventIds.length > 0) {
      const eventsRes = await service
        .from("events")
        .select("id,title,event_type,city,country,starts_at,status,hidden_by_admin,event_access_type")
        .in("id", eventIds)
        .eq("status", "published")
        .in("event_access_type", ["public", "request"])
        .gte("starts_at", nowIso)
        .order("starts_at", { ascending: true })
        .limit(12);
      upcoming = ((eventsRes.data ?? []) as Array<Record<string, unknown>>)
        .filter((e) => e.hidden_by_admin !== true)
        .map((e) => ({
          id: String(e.id),
          title: String(e.title ?? "Event"),
          event_type: typeof e.event_type === "string" ? e.event_type : null,
          city: typeof e.city === "string" ? e.city : null,
          country: typeof e.country === "string" ? e.country : null,
          starts_at: String(e.starts_at),
          is_host: hostIds.has(String(e.id)),
        }));
    }

    return { upcoming, competitions: (competitionsRes.data ?? []) as Competition[] };
  } catch {
    return { upcoming: [], competitions: [] };
  }
}

/** "Request info" shows only when the teacher has info requests switched on (no row yet = on). Never throws. */
async function loadInfoRequestsEnabled(userId: string): Promise<boolean> {
  try {
    const { data: infoProfile } = await (getSupabaseServiceClient() as unknown as {
      from: (t: string) => { select: (c: string) => { eq: (k: string, v: string) => { maybeSingle: () => Promise<{ data: { is_enabled?: boolean | null } | null }> } } };
    })
      .from("teacher_info_profiles")
      .select("is_enabled")
      .eq("user_id", userId)
      .maybeSingle();
    return !infoProfile || infoProfile.is_enabled !== false;
  } catch {
    return true;
  }
}

/** The member's teacher_profiles row, or null (table may not exist yet). Never throws. */
async function loadTeacherProfileRow(client: ReturnType<typeof getSupabasePublicClient>, userId: string): Promise<TeacherProfile | null> {
  try {
    const { data, error } = await client.from("teacher_profiles").select("*").eq("user_id", userId).maybeSingle();
    return !error && data ? (data as TeacherProfile) : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

type Params = { id: string };

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { id } = await params;
  try {
    const supabase = getSupabasePublicClient();
    const [{ data: profile }, { data: page }] = await Promise.all([
      supabase.from("profiles").select("display_name,avatar_url,roles,city,country,username").eq("user_id", id).maybeSingle(),
      supabase.from("teacher_profiles").select("*").eq("user_id", id).maybeSingle(),
    ]);
    if (!profile?.display_name) return { title: `${DANCE_PAGE_NAME} — ConXion` };
    const label = resolveDancePageLabel((page as TeacherProfile | null)?.page_label, profile.roles as string[] | null);
    const name = String(profile.display_name);
    const location = [profile.city, profile.country].filter(Boolean).join(", ");
    const title = `${name} · ${label} — ConXion`;
    const headline = (page as TeacherProfile | null)?.headline;
    const description = headline
      ? headline.slice(0, 160)
      : `${name}${location ? ` · ${location}` : ""}. Upcoming events, competitions and dance journey on ConXion.`;
    const avatarUrl = resolveAvatarUrl({ avatarUrl: profile.avatar_url as string | null });
    const images = avatarUrl ? [{ url: avatarUrl, width: 400, height: 400, alt: name }] : [];
    return {
      title,
      description,
      alternates: { canonical: `${readPublicAppUrl()}${dancePagePath({ username: profile.username as string | null, userId: id })}` },
      openGraph: { title, description, images, type: "profile" },
      twitter: { card: "summary", title, description, images: images.map((i) => i.url) },
    };
  } catch {
    return { title: `${DANCE_PAGE_NAME} — ConXion` };
  }
}

export default async function TeacherProfilePage({
  params,
}: {
  params: Promise<Params>;
}) {
  const { id } = await params;

  let supabase: ReturnType<typeof getSupabasePublicClient>;
  try {
    supabase = getSupabasePublicClient();
  } catch {
    redirect(`/profile/${id}`);
  }

  // Speed: reads that don't depend on each other start together (the page used to wait for ~6 in a row).
  const teacherProfilePromise = loadTeacherProfileRow(supabase, id);
  const activityPromise = fetchDancePageActivity(id);
  const infoRequestsEnabledPromise = loadInfoRequestsEnabled(id);

  // ── 1. Fetch profile row ────────────────────────────────────────────────
  const { data: profileRow, error: profileError } = await supabase
    .from("profiles")
    .select("user_id, username, display_name, avatar_url, roles, city, country, verified, verified_label")
    .eq("user_id", id)
    .maybeSingle();

  if (profileError || !profileRow) {
    redirect(`/profile/${id}`);
  }

  // Access check: Dance Page eligibility (any member during early access)
  const roles: string[] = Array.isArray(profileRow.roles) ? profileRow.roles : [];
  if (!isTeacherProfileEligible(roles)) {
    redirect(`/profile/${id}`);
  }

  // ── 2. Fetch teacher_profiles row ───────────────────────────────────────
  const teacherProfile: TeacherProfile | null = await teacherProfilePromise;

  const isVerified = isPaymentVerified(profileRow as Record<string, unknown>);
  if (
    !teacherProfile ||
    !teacherProfile.is_public ||
    !canUseTeacherProfile({
      roles,
      teacherProfileEnabled: teacherProfile.teacher_profile_enabled,
      trialEndsAt: teacherProfile.teacher_profile_trial_ends_at,
      isVerified,
    })
  ) {
    // Not a redirect to the (members-only) profile: a visitor would land on the login screen
    // with no idea why. Say plainly that this Dance Page isn't live.
    const name = typeof profileRow.display_name === "string" && profileRow.display_name.trim() ? profileRow.display_name : "This dancer";
    return (
      <div className="min-h-screen bg-[#0e0e0e] text-white">
        <Nav />
        <main className="mx-auto flex max-w-md flex-col items-center px-6 pb-32 pt-24 text-center">
          <span className="material-symbols-outlined text-[44px] text-[#ff51fa]">auto_awesome</span>
          <h1 className="mt-4 text-2xl font-black tracking-tight">{name}&apos;s Dance Page isn&apos;t live yet</h1>
          <p className="mt-3 text-sm leading-6 text-zinc-400">
            It&apos;s switched off or still being set up. If it&apos;s yours: My Profile → Edit profile → Dance Page → turn it on.
          </p>
          <Link
            href="/events"
            className="mt-8 rounded-full bg-gradient-to-r from-[#c1fffe] to-[#ff51fa] px-6 py-3 text-sm font-black uppercase tracking-widest text-zinc-900"
          >
            Explore dance events
          </Link>
        </main>
      </div>
    );
  }

  // ── 3–7. Parallel fetches ───────────────────────────────────────────────
  const [
    infoBlocksResult,
    regularClassesResult,
    eventTeachingResult,
    profileMediaResult,
    manualRefsResult,
    verifiedRefsResult,
  ] = await Promise.allSettled([
    supabase
      .from("teacher_info_blocks")
      .select("*")
      .eq("user_id", id)
      .eq("is_active", true),
    supabase
      .from("teacher_regular_classes")
      .select("*")
      .eq("user_id", id)
      .eq("is_active", true)
      .order("position", { ascending: true }),
    supabase
      .from("teacher_event_teaching")
      .select("*")
      .eq("user_id", id)
      .eq("is_active", true)
      .order("start_date", { ascending: false, nullsFirst: false }),
    supabase
      .from("profile_media")
      .select("*")
      .eq("user_id", id)
      .eq("status", "ready"),
    supabase
      .from("teacher_references")
      .select("id,client_name,client_context,testimonial,rating,reference_year,sort_order")
      .eq("teacher_user_id", id)
      .eq("is_public", true)
      .eq("status", "published")
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true }),
    supabase
      .from("references")
      .select("id,reference_from_user_id,reference_context_tag,reference_content,rating,created_at,profiles!reference_from_user_id(display_name)")
      .eq("reference_to_user_id", id)
      .order("created_at", { ascending: false }),
  ]);

  const infoBlocks: TeacherInfoBlock[] =
    infoBlocksResult.status === "fulfilled" && infoBlocksResult.value.data
      ? infoBlocksResult.value.data
          .map((row) => normalizeTeacherInfoBlockRow(row))
          .filter((b): b is TeacherInfoBlock => b !== null)
      : [];

  const regularClasses: RegularClass[] =
    regularClassesResult.status === "fulfilled" && regularClassesResult.value.data
      ? (regularClassesResult.value.data as RegularClass[])
      : [];

  const eventTeaching: EventTeaching[] =
    eventTeachingResult.status === "fulfilled" && eventTeachingResult.value.data
      ? (eventTeachingResult.value.data as EventTeaching[])
      : [];

  const profileMedia: ProfileMediaItem[] =
    profileMediaResult.status === "fulfilled" && profileMediaResult.value.data
      ? sortProfileMedia(
          profileMediaResult.value.data
            .map((row) => normalizeProfileMediaRow(row))
            .filter((item): item is ProfileMediaItem => item !== null)
        )
      : [];

  const manualRefs: TeacherReference[] =
    manualRefsResult.status === "fulfilled" && manualRefsResult.value.data
      ? (manualRefsResult.value.data as any[]).map((r) => ({ ...r, verified: false }))
      : [];

  const verifiedRefs: TeacherReference[] =
    verifiedRefsResult.status === "fulfilled" && verifiedRefsResult.value.data
      ? (verifiedRefsResult.value.data as any[]).map((r) => ({
          id: r.id,
          client_name: (r.profiles as any)?.display_name ?? "Member",
          client_context: r.reference_context_tag ?? null,
          testimonial: r.reference_content ?? "",
          rating: typeof r.rating === "number" ? r.rating : null,
          reference_year: r.created_at ? new Date(r.created_at).getFullYear() : null,
          verified: true,
        }))
      : [];

  const teacherReferences: TeacherReference[] = [...verifiedRefs, ...manualRefs];

  const [{ upcoming: upcomingEvents, competitions }, infoRequestsEnabled] = await Promise.all([
    activityPromise,
    infoRequestsEnabledPromise,
  ]);
  const pageLabel = resolveDancePageLabel(teacherProfile.page_label, roles);
  const showTeaching = showsTeachingSections(pageLabel, roles);
  // Public page shows only what's filled in: no empty "No events listed yet" boxes.
  const showStagePresence = eventTeaching.length > 0;

  // ── Derived values ───────────────────────────────────────────────────────
  const displayName: string = profileRow.display_name ?? "Unknown";
  const avatarUrl = resolveAvatarUrl({ avatarUrl: profileRow.avatar_url });
  const socialProfileHref =
    typeof profileRow.username === "string" && profileRow.username.trim().length > 0
      ? `/u/${encodeURIComponent(profileRow.username)}`
      : `/profile/${id}`;
  const languages: string[] = Array.isArray(teacherProfile?.languages)
    ? teacherProfile.languages!
    : [];

  const hasAbout = Boolean(teacherProfile.bio || languages.length || profileMedia.some((m) => m.kind === "video") || infoBlocks.length);
  const mobileSections = [
    hasAbout ? { id: "about", label: "About" } : null,
    showTeaching ? { id: "book", label: "Book" } : null,
    showTeaching && regularClasses.length > 0 ? { id: "classes", label: "Classes" } : null,
    upcomingEvents.length > 0 ? { id: "next", label: "Events" } : null,
    competitions.length > 0 ? { id: "competitions", label: "Competitions" } : null,
    showStagePresence ? { id: "stage", label: "Stage" } : null,
    teacherReferences.length > 0 ? { id: "references", label: "Reviews" } : null,
  ].filter((section): section is { id: string; label: string } => section !== null);

  return (
    <div className="min-h-screen bg-[#0e0e0e] text-white">
      <Nav />

      <div className="mx-auto max-w-7xl overflow-x-clip px-4 sm:px-6 lg:px-8 pt-4 lg:pt-6 pb-40 md:pb-24">

        {/* ── Hero ────────────────────────────────────────────────────────── */}
        <section className="relative grid grid-cols-1 lg:grid-cols-12 gap-3 sm:gap-10 lg:gap-12 mb-5 sm:mb-20 lg:mb-24">
          {/* Share + Switch Profile - Top right of hero section (desktop) */}
          <div className="hidden lg:flex items-center gap-2 absolute top-0 right-0 z-30">
            <ShareTeacherProfileButton displayName={displayName} size="compact" />
            <TeacherOwnerActions profileUserId={id} socialProfileHref={socialProfileHref} size="compact" />
          </div>

          {/* Left: photo */}
          <div className="lg:col-span-5">
            {/* Share + Switcher row (mobile only) */}
            <div className="flex items-center justify-end mb-2 lg:hidden">
              <div className="flex items-center gap-2">
                <ShareTeacherProfileButton displayName={displayName} size="compact" />
                <TeacherOwnerActions profileUserId={id} socialProfileHref={socialProfileHref} size="compact" />
              </div>
            </div>

            <div className="relative hidden lg:block">
              {/* Outer neon glow blur */}
              <div className="absolute inset-0 rounded-[22px] bg-gradient-to-br from-[#9333ea]/30 to-[#ff51fa]/40 blur-2xl -z-10 scale-110" />

              {/* Gradient border wrapper */}
              <div className="relative rounded-[20px] p-[2px] bg-gradient-to-br from-zinc-800/20 via-[#9333ea]/60 to-[#ff51fa]/80">
                <div className="rounded-[18px] overflow-hidden">
                  {avatarUrl ? (
                    <Image
                      src={avatarUrl}
                      alt={displayName}
                      width={600}
                      height={520}
                      className="w-full h-[340px] sm:h-[440px] lg:h-[520px] object-cover"
                      priority
                    />
                  ) : (
                    <div className="w-full h-[340px] sm:h-[440px] lg:h-[520px] bg-gradient-to-br from-zinc-800 to-zinc-900 flex items-center justify-center">
                      <span className="text-8xl font-black text-zinc-600">
                        {displayName.charAt(0).toUpperCase()}
                      </span>
                    </div>
                  )}
                </div>

                {/* Verified badge overlay */}
                {isVerified && (
                  <div className="absolute -bottom-4 -right-4 z-20 flex items-center gap-2.5 rounded-2xl border border-white/10 bg-zinc-900/90 px-4 py-2.5 backdrop-blur-xl"
                    style={{ boxShadow: "0 0 18px rgba(0,245,255,0.18), 0 0 6px rgba(255,0,255,0.12)" }}>
                    <span
                      className="material-symbols-outlined text-[22px]"
                      style={{ fontVariationSettings: "'FILL' 1", background: "linear-gradient(135deg,#00F5FF,#FF00FF)", WebkitBackgroundClip: "text", WebkitTextFillColor: "transparent" }}
                    >
                      verified
                    </span>
                    <p className="bg-gradient-to-r from-[#00F5FF] to-[#FF00FF] bg-clip-text text-xs font-black uppercase tracking-[0.18em] text-transparent">
                      Verified
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Right: info */}
          <div className="lg:col-span-7 flex flex-col justify-center">
            <div className="flex items-center gap-4 lg:block">
              {/* Phones: round photo beside the name (the big photo is desktop only) */}
              <div className="relative shrink-0 lg:hidden">
                <div className="rounded-full bg-gradient-to-br from-[#c1fffe] via-[#9333ea] to-[#ff51fa] p-[2.5px]">
                  {avatarUrl ? (
                    <Image src={avatarUrl} alt={displayName} width={176} height={176} className="h-[88px] w-[88px] rounded-full border-2 border-[#0e0e0e] object-cover" priority />
                  ) : (
                    <div className="flex h-[88px] w-[88px] items-center justify-center rounded-full border-2 border-[#0e0e0e] bg-zinc-800 text-3xl font-black text-zinc-500">
                      {displayName.charAt(0).toUpperCase()}
                    </div>
                  )}
                </div>
                {isVerified ? (
                  <span
                    className="material-symbols-outlined absolute -bottom-0.5 -right-0.5 rounded-full bg-[#0e0e0e] p-0.5 text-[22px]"
                    style={{ fontVariationSettings: "'FILL' 1", color: "#7c9bff" }}
                    aria-label="Verified"
                  >
                    verified
                  </span>
                ) : null}
              </div>
              <div className="min-w-0">
                {/* Page label (Teacher, Artist, DJ, …) */}
                <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-[#ff51fa]/30 bg-[#ff51fa]/10 px-2.5 py-0.5 text-[10px] font-black uppercase tracking-[0.2em] text-[#ffb3fb] lg:px-3 lg:py-1 lg:text-[11px]">
                  <span className="material-symbols-outlined text-[13px] lg:text-[14px]">auto_awesome</span>
                  {pageLabel}
                </span>

                {/* Name */}
                <h1 className="font-black text-[28px] sm:text-6xl lg:text-7xl tracking-tighter text-white mt-1.5 lg:mt-4 leading-[1.05] lg:leading-none">
                  {displayName}
                </h1>
                {(profileRow.city || profileRow.country) ? (
                  <p className="mt-1 flex items-center gap-1 text-[13px] text-zinc-400 lg:hidden">
                    <span className="material-symbols-outlined text-[15px] text-[#c1fffe]">location_on</span>
                    {[profileRow.city, profileRow.country].filter(Boolean).join(", ")}
                  </p>
                ) : null}
              </div>
            </div>

            {/* Headline */}
            {teacherProfile?.headline && (
              <p className="text-[15px] leading-snug sm:text-2xl text-zinc-400 italic mt-3 lg:mt-2">
                {teacherProfile.headline}
              </p>
            )}

            {/* Location */}
            {(profileRow.city || profileRow.country) && (
              <div className="hidden lg:flex flex-wrap gap-8 mt-6 text-zinc-300 text-sm">
                <span className="flex items-center gap-1.5">
                  <span className="material-symbols-outlined text-[#c1fffe] text-lg">location_on</span>
                  {[profileRow.city, profileRow.country].filter(Boolean).join(", ")}
                </span>
              </div>
            )}

            {/* CTA buttons */}
            <div id="dance-hero-cta">
            {showTeaching ? (
              <TeacherHeroActions
                userId={id}
                displayName={displayName}
                avatarUrl={avatarUrl}
                showRequestInfo={infoRequestsEnabled}
              />
            ) : (
              <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-3 pt-6">
                <Link
                  href={socialProfileHref}
                  className="bg-gradient-to-r from-[#c1fffe] to-[#ff51fa] text-zinc-900 px-8 py-4 rounded-full font-black uppercase text-sm tracking-widest flex items-center justify-center gap-2 hover:scale-105 transition-transform shadow-[0_0_30px_rgba(193,255,254,0.3)]"
                >
                  Connect on ConXion
                  <span className="material-symbols-outlined text-[18px]">person_add</span>
                </Link>
              </div>
            )}
            </div>
          </div>
        </section>

        <DancePageMobileBar
          userId={id}
          displayName={displayName}
          avatarUrl={avatarUrl}
          showTeaching={showTeaching}
          showAsk={infoRequestsEnabled}
          connectHref={socialProfileHref}
          sections={mobileSections}
        />

        {/* ── Biography · Videos (tabbed) + Services + Booking ───────────── */}
        <div id="about" className="scroll-mt-16">
        <TeacherExperiencesSection
          infoBlocks={infoBlocks}
          videos={profileMedia.filter((m) => m.kind === "video")}
          bio={teacherProfile.bio}
          languages={languages}
        />
        </div>

        {showTeaching ? (
        <>
        {/* ── Private Class Booking ─────────────────────────────────────────── */}
        <section id="book" data-tour="tour-book-session" className="mb-10 scroll-mt-16 sm:mb-24">
          <div className="mb-3">
            <h2 className="font-black text-2xl sm:text-4xl tracking-tighter text-white">Book a private class</h2>
            <p className="mt-2 text-sm text-zinc-500">Pick a day and time. {displayName.split(" ")[0] || "The teacher"} confirms in Messages.</p>
          </div>
          <div>
            <TeacherBookingCalendar teacherUserId={id} teacherName={displayName} />
          </div>
        </section>

        {/* ── Weekly Classes — only when there are some ─────────────────────── */}
        {regularClasses.length > 0 ? (
        <section id="classes" className="mb-10 scroll-mt-16 sm:mb-24">
          <div className="mb-5 sm:mb-12">
            <h2 className="font-black text-2xl sm:text-4xl tracking-tighter text-white">Weekly Classes</h2>
            <p className="text-zinc-500 mt-3">{infoRequestsEnabled ? "Regular group classes. Questions about joining? Tap Ask." : "Regular group classes."}</p>
          </div>
          {regularClasses.length === 0 ? (
            <div className="border border-white/5 border-dashed rounded-2xl p-10 flex flex-col items-center justify-center gap-3 text-center">
              <span className="material-symbols-outlined text-zinc-700 text-4xl">calendar_month</span>
              <p className="text-zinc-600 text-sm">No weekly classes listed yet.</p>
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              {regularClasses.map((cls) => (
                <div
                  key={cls.id}
                  className="bg-zinc-900/40 backdrop-blur-xl flex flex-col md:flex-row items-start md:items-center justify-between p-4 sm:p-6 rounded-2xl group hover:bg-zinc-900/60 transition-colors border border-white/5"
                >
                  <div className="flex items-center gap-5 sm:gap-10">
                    <div className="text-center min-w-[64px]">
                      {cls.weekday != null ? (
                        <p className="font-black text-2xl text-[#c1fffe]">{WEEKDAY_SHORT[cls.weekday]}</p>
                      ) : (
                        <p className="font-black text-base uppercase text-[#c1fffe]">Flexible</p>
                      )}
                      <p className="text-xs text-zinc-500 font-bold uppercase">
                        {formatTime(cls.start_time)}
                      </p>
                      {cls.duration_min ? (
                        <p className="mt-0.5 text-[10px] text-zinc-600 font-semibold uppercase">
                          {cls.duration_min} min
                        </p>
                      ) : null}
                    </div>
                    <div>
                      <h4 className="font-bold text-xl mb-1 text-white">{cls.title}</h4>
                      {(cls.venue_name || cls.city || cls.country) && (
                        <div className="flex items-center gap-1.5 text-zinc-500">
                          <span className="material-symbols-outlined text-sm">location_on</span>
                          <p className="text-sm">
                            {[cls.venue_name, cls.city, cls.country].filter(Boolean).join(", ")}
                          </p>
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-3 mt-4 md:mt-0">
                    {cls.style && (
                      <span className="px-3 py-1 rounded-full bg-zinc-800 text-zinc-400 text-[10px] font-bold uppercase tracking-widest">
                        {cls.style}
                      </span>
                    )}
                    {cls.level && (
                      <span className="px-3 py-1 rounded-full bg-zinc-800 text-zinc-400 text-[10px] font-bold uppercase tracking-widest">
                        {cls.level}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
        ) : null}

        </>
        ) : null}

        {/* ── Upcoming events (where to find them next) — only when there are some ── */}
        {upcomingEvents.length > 0 ? (
        <section id="next" className="mb-10 scroll-mt-16 sm:mb-24">
          <div className="mb-4 sm:mb-10">
            <h2 className="font-black text-2xl sm:text-4xl tracking-tighter text-white">Where to find me next</h2>
            <p className="mt-2 text-sm text-zinc-500">Upcoming events, socials and festivals on ConXion.</p>
          </div>
          {upcomingEvents.length === 0 ? (
            <div className="border border-white/5 border-dashed rounded-2xl p-10 flex flex-col items-center justify-center gap-3 text-center">
              <span className="material-symbols-outlined text-zinc-700 text-4xl">event_upcoming</span>
              <p className="text-zinc-600 text-sm">No upcoming events yet.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {upcomingEvents.map((event) => (
                <Link
                  key={event.id}
                  href={`/events/${event.id}`}
                  className="group flex flex-col gap-2 rounded-2xl border border-white/5 bg-zinc-900/40 p-5 transition-colors hover:border-[#c1fffe]/30 hover:bg-zinc-900/70"
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[11px] font-black uppercase tracking-[0.18em] text-[#ff51fa]">{formatUpcomingDate(event.starts_at, event.country)}</p>
                    {event.is_host ? (
                      <span className="rounded-full bg-[#c1fffe]/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-widest text-[#c1fffe]">Organizer</span>
                    ) : null}
                  </div>
                  <h4 className="text-lg font-bold leading-snug text-white group-hover:text-[#c1fffe]">{event.title}</h4>
                  <p className="text-sm text-zinc-500">
                    {[event.event_type, [event.city, event.country].filter(Boolean).join(", ")].filter(Boolean).join(" · ")}
                  </p>
                </Link>
              ))}
            </div>
          )}
        </section>
        ) : null}

        {/* ── Competition history ──────────────────────────────────────────── */}
        {competitions.length > 0 ? (
        <section id="competitions" className="mb-10 scroll-mt-16 sm:mb-24">
          <div className="mb-4 sm:mb-10">
            <h2 className="font-black text-2xl sm:text-4xl tracking-tighter text-white">Competitions</h2>
            <p className="mt-2 text-sm text-zinc-500">Results and divisions over the years.</p>
          </div>
          {competitions.length === 0 ? (
            <div className="border border-white/5 border-dashed rounded-2xl p-10 flex flex-col items-center justify-center gap-3 text-center">
              <span className="material-symbols-outlined text-zinc-700 text-4xl">emoji_events</span>
              <p className="text-zinc-600 text-sm">No competitions added yet.</p>
            </div>
          ) : (
            <div className="flex flex-col divide-y divide-white/5 rounded-2xl border border-white/5 bg-zinc-900/30">
              {competitions.map((c) => (
                <div key={c.id} className="flex flex-col gap-2 p-5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-4">
                    <p className="min-w-[52px] font-black text-xl text-[#c1fffe]">{c.year}</p>
                    <div>
                      <h4 className="font-bold text-white">{c.event_name}</h4>
                      <p className="text-sm text-zinc-500">
                        {[c.style, c.division, c.role, [c.city, c.country].filter(Boolean).join(", ")].filter(Boolean).join(" · ")}
                      </p>
                    </div>
                  </div>
                  <span
                    className={`w-fit rounded-full px-3 py-1 text-[10px] font-black uppercase tracking-widest ${
                      c.result === "Winner"
                        ? "bg-gradient-to-r from-[#00F5FF] to-[#FF00FF] text-[#071116]"
                        : c.result === "Finalist"
                          ? "bg-[#ff51fa]/15 text-[#ffb3fb]"
                          : "bg-zinc-800 text-zinc-400"
                    }`}
                  >
                    {c.result}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
        ) : null}

        {/* ── Stage Presence (festivals taught / performed at) ─────────────── */}
        {showStagePresence ? (
        <section id="stage" className="mb-10 scroll-mt-16 sm:mb-24">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-16">
            <div className="lg:col-span-4">
              <h2 className="font-black text-2xl sm:text-5xl tracking-tighter leading-none mb-4 sm:mb-6 text-white">
                <span className="lg:hidden">Stage Presence</span>
                <span className="hidden lg:inline">Stage<br />Presence</span>
              </h2>
              <p className="text-zinc-500 leading-relaxed">
                Festivals, congresses and stages taught or performed at.
              </p>
            </div>
            <div className="lg:col-span-8 space-y-10 relative">
              {eventTeaching.length === 0 ? (
                <div className="border border-white/5 border-dashed rounded-2xl p-10 flex flex-col items-center justify-center gap-3 text-center">
                  <span className="material-symbols-outlined text-zinc-700 text-4xl">public</span>
                  <p className="text-zinc-600 text-sm">No events listed yet.</p>
                </div>
              ) : (
                <>
                  {/* Vertical gradient line */}
                  <div className="absolute left-0 top-0 bottom-0 w-px bg-gradient-to-b from-[#c1fffe]/50 to-transparent" />
                  {eventTeaching.map((event, i) => (
                    <div key={event.id} className="pl-10 relative">
                      <div
                        className={`absolute left-[-5px] top-1 w-2.5 h-2.5 rounded-full ${
                          i === 0
                            ? "bg-[#c1fffe] shadow-[0_0_10px_#c1fffe]"
                            : "bg-zinc-800"
                        }`}
                      />
                      <p
                        className={`font-black text-xs tracking-[0.2em] uppercase mb-2 ${
                          i === 0 ? "text-[#ff51fa]" : "text-zinc-600"
                        }`}
                      >
                        {formatEventDate(event.start_date)}
                      </p>
                      <h4 className="text-lg sm:text-2xl font-bold text-white mb-1">{event.event_name}</h4>
                      <p className="text-zinc-500 italic mb-3">
                        {[event.city, event.country].filter(Boolean).join(", ")}
                      </p>
                      {event.role && (
                        <span className="px-3 py-1 rounded bg-zinc-900 text-zinc-400 text-[10px] font-bold uppercase tracking-widest">
                          {event.role}
                        </span>
                      )}
                    </div>
                  ))}
                </>
              )}
            </div>
          </div>
        </section>
        ) : null}

        {/* ── References ───────────────────────────────────────────────────── */}
        <div id="references">
          <TeacherReferencesSection references={teacherReferences} />
        </div>

      </div>
    </div>
  );
}
