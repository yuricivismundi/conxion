import { toUserMessage } from "@/lib/errors/user-message";
"use client";
/* eslint-disable @next/next/no-img-element */

import Link from "next/link";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import PullToRefreshIndicator from "@/components/PullToRefreshIndicator";
import { copyText } from "@/lib/share/copy-link";
import { usePullToRefresh } from "@/hooks/usePullToRefresh";
import { useDebounce } from "@/hooks/useDebounce";
import { useRouter, useSearchParams } from "next/navigation";
import Nav from "@/components/Nav";
import PaginationControls from "@/components/PaginationControls";
import EventHeroImage from "@/components/events/EventHeroImage";
import EventsExploreSkeleton, { EventsCardsSkeleton } from "@/components/events/EventsExploreSkeleton";
import MapboxLocationSearch from "@/components/maps/MapboxLocationSearch";
import type { MapboxPlaceResult } from "@/lib/maps/mapbox";
import { supabase } from "@/lib/supabase/client";
import {
  type EventMemberRecord,
  type EventRecord,
  type EventRequestRecord,
  type LiteProfile,
  mapEventMemberRows,
  mapEventRequestRows,
  mapEventRows,
  mapProfileRows,
  pickEventFallbackHeroUrl,
  pickEventHeroUrl, dayKeyInZone } from "@/lib/events/model";
import { eventAccessTypeShortLabel, isEventDiscoverable } from "@/lib/events/access";
import { cx } from "@/lib/cx";

const CORE_DANCE_STYLES = ["bachata", "salsa", "kizomba", "tango", "zouk"] as const;

type DatePreset = "any" | "today" | "tomorrow" | "this_weekend" | "this_week" | "next_week" | "this_month" | "custom";
type EventResponseState = "interested" | "going" | "waitlist" | "request_sent";

type DateRange = {
  start: string;
  end: string;
};

const PUBLIC_EVENTS_CAP = 12;
const EVENTS_PAGE_SIZE = 12;
const PAST_EVENTS_CUTOFF_MONTHS = 3;
const ACTION_TOAST_MS = 3000;


function localIso(date: Date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function atStartOfDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function addDays(date: Date, days: number) {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

function resolveDateRange(preset: DatePreset, customFrom: string, customTo: string): DateRange {
  const today = atStartOfDay(new Date());
  const dayOfWeek = today.getDay(); // Sun 0 ... Sat 6

  if (preset === "any") return { start: "", end: "" };
  if (preset === "custom") {
    return {
      start: customFrom || "",
      end: customTo || "",
    };
  }

  if (preset === "today") {
    const iso = localIso(today);
    return { start: iso, end: iso };
  }

  if (preset === "tomorrow") {
    const iso = localIso(addDays(today, 1));
    return { start: iso, end: iso };
  }

  if (preset === "this_weekend") {
    const daysToSaturday = (6 - dayOfWeek + 7) % 7;
    const saturday = addDays(today, daysToSaturday);
    const sunday = addDays(saturday, 1);
    return { start: localIso(saturday), end: localIso(sunday) };
  }

  if (preset === "this_week") {
    const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const monday = addDays(today, mondayOffset);
    const sunday = addDays(monday, 6);
    return { start: localIso(monday), end: localIso(sunday) };
  }

  if (preset === "next_week") {
    const mondayOffset = dayOfWeek === 0 ? 1 : 8 - dayOfWeek;
    const monday = addDays(today, mondayOffset);
    const sunday = addDays(monday, 6);
    return { start: localIso(monday), end: localIso(sunday) };
  }

  // this_month
  const first = new Date(today.getFullYear(), today.getMonth(), 1);
  const last = new Date(today.getFullYear(), today.getMonth() + 1, 0);
  return { start: localIso(first), end: localIso(last) };
}

function eventTypeBadge(eventType: string) {
  switch (eventType.toLowerCase()) {
    case "festival":     return "border-fuchsia-300/35 bg-fuchsia-400/15 text-fuchsia-100";
    case "workshop":     return "border-cyan-300/35 bg-cyan-300/15 text-cyan-100";
    case "masterclass":  return "border-cyan-300/35 bg-cyan-300/15 text-cyan-100";
    case "competition":  return "border-amber-300/35 bg-amber-400/15 text-amber-100";
    case "social":
    default:             return "border-emerald-300/35 bg-emerald-400/15 text-emerald-100";
  }
}

// Times are shown in the event city's own time zone (a Barcelona social at 21:00 reads 21:00 everywhere).
function eventDateBadgeParts(value: string, timeZone?: string | null) {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return { month: "--", day: "--", weekday: "--" };
  const tz = timeZone ?? undefined;
  return {
    weekday: new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: tz }).format(parsed),
    month: new Intl.DateTimeFormat("en-US", { month: "short", timeZone: tz }).format(parsed).toUpperCase(),
    day: new Intl.DateTimeFormat("en-US", { day: "2-digit", timeZone: tz }).format(parsed),
  };
}

function formatEventRangeWithWeekday(startsAt: string, endsAt: string, timeZone?: string | null) {
  const start = new Date(startsAt);
  const end = new Date(endsAt);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return "Date not set";
  const tz = timeZone ?? undefined;

  const sameDay = dayKeyInZone(start, timeZone) === dayKeyInZone(end, timeZone);
  const sameMonth = dayKeyInZone(start, timeZone).slice(0, 7) === dayKeyInZone(end, timeZone).slice(0, 7);
  const startWeekday = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: tz }).format(start);
  const endWeekday = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: tz }).format(end);
  const startMonthDay = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: tz }).format(start);
  const endMonthDay = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: tz }).format(end);

  // An overnight social (ends within 24h) is one night, not a two-day event.
  const overnight = end.getTime() > start.getTime() && end.getTime() - start.getTime() < 24 * 60 * 60 * 1000;
  if (sameDay || overnight) return `${startWeekday}, ${startMonthDay}`;
  if (sameMonth) return `${startWeekday}, ${startMonthDay} - ${endWeekday}, ${endMonthDay}`;
  return `${startWeekday}, ${startMonthDay} - ${endWeekday}, ${endMonthDay}`;
}

function formatEventStartTime(startsAt: string, timeZone?: string | null) {
  const start = new Date(startsAt);
  if (Number.isNaN(start.getTime())) return "";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: timeZone ?? undefined,
    hour: "2-digit",
    hourCycle: "h23",
    minute: "2-digit",
  }).format(start);
}

function getTimelineStatus(event: EventRecord) {
  if (event.status === "cancelled") {
    return {
      label: "Cancelled",
      textClass: "text-rose-300/90",
    };
  }

  const now = Date.now();
  const start = new Date(event.startsAt).getTime();
  const end = new Date(event.endsAt).getTime();
  if (!Number.isNaN(start) && !Number.isNaN(end)) {
    if (start <= now && now <= end) {
      return {
        label: "Happening now",
        textClass: "text-red-400",
      };
    }

    if (end < now) {
      return {
        label: "Ended",
        textClass: "text-slate-400",
      };
    }
  }

  const startDay = event.startsAt.slice(0, 10);
  const tomorrowDay = localIso(addDays(atStartOfDay(new Date()), 1));
  if (startDay === tomorrowDay) {
    return {
      label: "Tomorrow",
      textClass: "text-cyan-200/90",
    };
  }

  return {
    label: "Upcoming",
    textClass: "text-emerald-300/90",
  };
}

function friendSummary(names: string[], total: number) {
  if (!total) return "";
  if (total <= 3) return names.join(", ");
  if (names.length === 1) return `${names[0]} and ${total - 1} friends`;
  if (names.length === 2) return `${names[0]}, ${names[1]} and ${total - 2} friends`;
  return `${names[0]}, ${names[1]}, ${names[2]} and ${total - 3} friends`;
}

function getResponseStateFromMembership(membership: EventMemberRecord | null | undefined): EventResponseState | null {
  if (!membership) return null;
  if (membership.status === "going") return "going";
  if (membership.status === "waitlist") return "waitlist";
  if (membership.status === "interested") return "interested";
  return null;
}

function getResponseStateFromParticipation(
  membership: EventMemberRecord | null | undefined,
  request: EventRequestRecord | null | undefined
): EventResponseState | null {
  if (request?.status === "pending") return "request_sent";
  const membershipState = getResponseStateFromMembership(membership);
  if (membershipState) return membershipState;
  return null;
}

function responseLabel(state: EventResponseState | null) {
  if (state === "going") return "Joining";
  if (state === "waitlist") return "Waitlist";
  if (state === "request_sent") return "Request sent";
  return "Interested";
}

function responseButtonTone(state: EventResponseState | null) {
  if (state === "going") {
    return "border-emerald-300/35 bg-emerald-400/18 text-emerald-50 hover:bg-emerald-400/24";
  }
  if (state === "waitlist") {
    return "border-amber-300/35 bg-amber-400/18 text-amber-50 hover:bg-amber-400/24";
  }
  if (state === "request_sent") {
    return "border-fuchsia-300/35 bg-fuchsia-400/18 text-fuchsia-50 hover:bg-fuchsia-400/24";
  }
  if (state === "interested") {
    return "border-cyan-300/35 bg-[linear-gradient(90deg,rgba(34,211,238,0.16),rgba(217,70,239,0.14))] text-cyan-50 hover:brightness-110";
  }
  return "border-white/10 bg-white/8 text-white/90 hover:bg-white/12";
}

function upsertLocalMembership(
  memberships: EventMemberRecord[],
  params: { eventId: string; userId: string; status: EventMemberRecord["status"] }
) {
  const nextMembership = memberships.find((membership) => membership.eventId === params.eventId && membership.userId === params.userId);
  const nowIso = new Date().toISOString();

  if (nextMembership) {
    return memberships.map((membership) =>
      membership.eventId === params.eventId && membership.userId === params.userId
        ? {
            ...membership,
            status: params.status,
            updatedAt: nowIso,
          }
        : membership
    );
  }

  return [
    ...memberships,
    {
      id: `local-${params.eventId}-${params.userId}`,
      eventId: params.eventId,
      userId: params.userId,
      memberRole: "guest",
      status: params.status,
      joinedAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];
}

function upsertLocalRequest(
  requests: EventRequestRecord[],
  params: { eventId: string; requesterId: string; requestId?: string | null; status: EventRequestRecord["status"] }
) {
  const nowIso = new Date().toISOString();
  const existing = requests.find(
    (request) => request.eventId === params.eventId && request.requesterId === params.requesterId
  );

  if (existing) {
    return requests.map((request) =>
      request.eventId === params.eventId && request.requesterId === params.requesterId
        ? {
            ...request,
            id: params.requestId ?? request.id,
            status: params.status,
            updatedAt: nowIso,
          }
        : request
    );
  }

  return [
    ...requests,
    {
      id: params.requestId ?? `local-request-${params.eventId}-${params.requesterId}`,
      eventId: params.eventId,
      requesterId: params.requesterId,
      note: null,
      status: params.status,
      decidedBy: null,
      decidedAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  ];
}

function removeLocalRequest(requests: EventRequestRecord[], params: { eventId: string; requesterId: string }) {
  return requests.filter(
    (request) => !(request.eventId === params.eventId && request.requesterId === params.requesterId)
  );
}

function responseIcon(state: EventResponseState | null) {
  if (state === "going") return "check_circle";
  if (state === "waitlist") return "schedule";
  if (state === "request_sent") return "mail";
  return "star";
}

function compactLocation(event: EventRecord, isAuthenticated: boolean) {
  const venueAddress = (event.venueAddress ?? "").trim();
  if (venueAddress) {
    const parts = venueAddress
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);

    const street = parts[0] ?? "";
    const neighborhood = parts[1] ?? "";

    if (isAuthenticated && street && neighborhood) return `${street}, ${neighborhood}`;
    if (isAuthenticated && street) return street;
    if (!isAuthenticated && neighborhood) return neighborhood;
  }

  const venue = (event.venueName ?? "").trim();
  if (venue) return venue;
  return [event.city, event.country].filter(Boolean).join(", ");
}

function EventsExplorePageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionInfo, setActionInfo] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [meId, setMeId] = useState<string | null>(null);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [myCity, setMyCity] = useState("");
  const [myCountry, setMyCountry] = useState("");

  const [events, setEvents] = useState<EventRecord[]>([]);
  const [allMembers, setAllMembers] = useState<EventMemberRecord[]>([]);
  const [myMemberships, setMyMemberships] = useState<EventMemberRecord[]>([]);
  const [myRequests, setMyRequests] = useState<EventRequestRecord[]>([]);
  const [profilesById, setProfilesById] = useState<Record<string, LiteProfile>>({});
  const [hostReferenceTotals, setHostReferenceTotals] = useState<Record<string, number>>({});
  const [connectedUserIds, setConnectedUserIds] = useState<string[]>([]);

  const [query, setQuery] = useState("");
  const [myLocationOnly, setMyLocationOnly] = useState(false);
  // Start on "My location" when there's enough happening near the member; once per visit, and they can turn it off.
  const myLocationAutoAppliedRef = useRef(false);
  useEffect(() => {
    if (myLocationAutoAppliedRef.current || (!myCity && !myCountry) || events.length === 0) return;
    myLocationAutoAppliedRef.current = true;
    const city = myCity.trim().toLowerCase();
    const country = myCountry.trim().toLowerCase();
    const nowMs = Date.now();
    const nearby = events.filter(
      (event) =>
        Date.parse(event.endsAt) > nowMs &&
        ((city && event.city.toLowerCase() === city) || (country && event.country.toLowerCase() === country))
    ).length;
    if (nearby >= 3) setMyLocationOnly(true);
  }, [events, myCity, myCountry]);
  const [connectionsOnly, setConnectionsOnly] = useState(false);
  const [typeFilter, setTypeFilter] = useState("all");
  const [modeFilter, setModeFilter] = useState<"all" | "public" | "request">("all");
  const [styleFilter, setStyleFilter] = useState("all");
  const [styleText, setStyleText] = useState("");
  const [referencesFilter, setReferencesFilter] = useState<"all" | "has" | "none">("all");
  const [countryFilter, setCountryFilter] = useState("all");
  const [allEventCountries, setAllEventCountries] = useState<string[]>([]);
  const [allEventCities, setAllEventCities] = useState<Array<{ country: string; city: string }>>([]);
  const [cityFilter, setCityFilter] = useState("all");
  const [locationQuery, setLocationQuery] = useState("");

  const [datePreset, setDatePreset] = useState<DatePreset>("any");
  const [customDateFrom, setCustomDateFrom] = useState("");
  const [customDateTo, setCustomDateTo] = useState("");

  const [filtersOpen, setFiltersOpen] = useState(false);
  const [responseMenuEventId, setResponseMenuEventId] = useState<string | null>(null);
  const [responseBusyEventId, setResponseBusyEventId] = useState<string | null>(null);
  const [eventsPage, setEventsPage] = useState(1);

  const requestedView = searchParams.get("view");
  const viewForcesPastOnly = requestedView === "past";
  const viewForcesOrganizingOnly = requestedView === "organizing";
  const viewForcesMyEventsOnly = requestedView === "mine" || viewForcesOrganizingOnly;
  const effectivePastOnly = isAuthenticated && viewForcesPastOnly;
  const effectiveMyEventsOnly = viewForcesMyEventsOnly;
  const effectiveOrganizingOnly = viewForcesOrganizingOnly;

  const effectiveDatePreset: DatePreset = !isAuthenticated && datePreset === "custom" ? "any" : datePreset;
  const effectiveCustomDateFrom = !isAuthenticated && datePreset === "custom" ? "" : customDateFrom;
  const effectiveCustomDateTo = !isAuthenticated && datePreset === "custom" ? "" : customDateTo;


  const closeMenus = useCallback(() => {
    setFiltersOpen(false);
    setResponseMenuEventId(null);
  }, []);

  useEffect(() => {
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeMenus();
    };
    window.addEventListener("keydown", onEscape);
    return () => window.removeEventListener("keydown", onEscape);
  }, [closeMenus]);

  useEffect(() => {
    if (!actionInfo) return;
    // A message with a link stays up long enough to copy it.
    const timer = window.setTimeout(() => setActionInfo(null), actionInfo.includes("http") ? 10000 : ACTION_TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [actionInfo]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);

    const [{ data: sessionData }, { data: authData, error: authErr }] = await Promise.all([
      supabase.auth.getSession(),
      supabase.auth.getUser(),
    ]);

    const token = sessionData.session?.access_token ?? null;
    let userId = authErr || !authData.user ? null : authData.user.id;

    // Verify a profile row exists; otherwise treat as anonymous so we
    // don't flash authenticated-only UI (Create button etc.) for users
    // with stale/incomplete sessions.
    if (userId) {
      const profileCheck = await supabase
        .from("profiles")
        .select("user_id")
        .eq("user_id", userId)
        .maybeSingle();
      if (!profileCheck.error && !profileCheck.data) {
        userId = null;
      }
    }

    setMeId(userId);
    setIsAuthenticated(Boolean(userId));

    // Fetch all distinct countries and cities from published events
    const locationRes = await supabase
      .from("events")
      .select("country,city")
      .eq("status", "published")
      .not("country", "is", null)
      .limit(2000);
    if (!locationRes.error && locationRes.data) {
      const rows = locationRes.data as Array<{ country: string; city: string }>;
      const countries = Array.from(new Set(rows.map((r) => r.country.trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b));
      setAllEventCountries(countries);
      setAllEventCities(rows.filter((r) => r.country?.trim() && r.city?.trim()).map((r) => ({ country: r.country.trim(), city: r.city.trim() })));
    }

    let eventRows: EventRecord[] = [];

    if (userId) {
      const nowIso = new Date().toISOString();
      const cutoff = new Date();
      cutoff.setMonth(cutoff.getMonth() - PAST_EVENTS_CUTOFF_MONTHS);
      const cutoffIso = cutoff.toISOString();
      const eventsQuery = effectivePastOnly
        ? supabase
            .from("events")
            .select("*")
            .eq("status", "published")
            .lt("ends_at", nowIso)
            .gte("ends_at", cutoffIso)
            .order("ends_at", { ascending: false })
            .limit(300)
        : supabase
            .from("events")
            .select("*")
            .eq("status", "published")
            .gte("ends_at", nowIso)
            .order("starts_at", { ascending: true })
            .limit(300);

      const [profileRes, eventsRes] = await Promise.all([
        supabase.from("profiles").select("city,country").eq("user_id", userId).maybeSingle(),
        eventsQuery,
      ]);

      if (profileRes.data) {
        const row = profileRes.data as Record<string, unknown>;
        setMyCity(typeof row.city === "string" ? row.city : "");
        setMyCountry(typeof row.country === "string" ? row.country : "");
      }

      if (eventsRes.error) {
        setError(eventsRes.error.message);
        setLoading(false);
        return;
      }

      eventRows = mapEventRows((eventsRes.data ?? []) as unknown[]);
    } else {
      setMyCity("");
      setMyCountry("");

      const eventsRes = await supabase.rpc("list_public_events_lite", { p_limit: 400 });
      if (eventsRes.error) {
        setError(eventsRes.error.message);
        setLoading(false);
        return;
      }
      // Visitors only see what's still to come (the list used to open on events that ended months ago).
      const now = Date.now();
      eventRows = mapEventRows((eventsRes.data ?? []) as unknown[]).filter((event) => {
        const end = new Date(event.endsAt).getTime();
        return Number.isNaN(end) || end >= now;
      });
    }

    setEvents(eventRows);

    if (!eventRows.length) {
      setAllMembers([]);
      setMyMemberships([]);
      setMyRequests([]);
      setProfilesById({});
      setHostReferenceTotals({});
      setConnectedUserIds([]);
      setLoading(false);
      return;
    }

    if (!userId || !token) {
      setAllMembers([]);
      setMyMemberships([]);
      setMyRequests([]);
      setProfilesById({});
      setHostReferenceTotals({});
      setConnectedUserIds([]);
      setLoading(false);
      return;
    }

    const eventIds = eventRows.map((event) => event.id);
    const hostIds = Array.from(new Set(eventRows.map((event) => event.hostUserId)));

    const [membersRes, myMembersRes, myRequestsRes] = await Promise.all([
      supabase
        .from("event_members")
        .select("*")
        .in("event_id", eventIds)
        .in("status", ["host", "going", "waitlist"]),
      supabase.from("event_members").select("*").eq("user_id", userId).in("event_id", eventIds),
      supabase
        .from("event_requests")
        .select("*")
        .eq("requester_id", userId)
        .in("event_id", eventIds)
        .eq("status", "pending"),
    ]);

    if (membersRes.error) {
      setAllMembers([]);
    } else {
      setAllMembers(mapEventMemberRows((membersRes.data ?? []) as unknown[]));
    }
    setMyMemberships(mapEventMemberRows((myMembersRes.data ?? []) as unknown[]));
    setMyRequests(mapEventRequestRows((myRequestsRes.data ?? []) as unknown[]));

    let acceptedConnections: Array<{ requester_id?: string; target_id?: string }> = [];
    const connectionsRes = await supabase
      .from("connections")
      .select("requester_id,target_id,status,blocked_by")
      .or(`requester_id.eq.${userId},target_id.eq.${userId}`)
      .eq("status", "accepted")
      .is("blocked_by", null)
      .limit(2000);

    if (connectionsRes.error) {
      const fallbackConnectionsRes = await supabase
        .from("connections")
        .select("requester_id,target_id,status")
        .or(`requester_id.eq.${userId},target_id.eq.${userId}`)
        .eq("status", "accepted")
        .limit(2000);
      if (!fallbackConnectionsRes.error) {
        acceptedConnections = (fallbackConnectionsRes.data ?? []) as Array<{ requester_id?: string; target_id?: string }>;
      }
    } else {
      acceptedConnections = (connectionsRes.data ?? []) as Array<{ requester_id?: string; target_id?: string }>;
    }

    const connectionIds = Array.from(
      new Set(
        acceptedConnections
          .map((row) => {
            const requester = typeof row.requester_id === "string" ? row.requester_id : "";
            const target = typeof row.target_id === "string" ? row.target_id : "";
            if (requester === userId) return target;
            if (target === userId) return requester;
            return "";
          })
          .filter(Boolean)
      )
    );

    setConnectedUserIds(connectionIds);

    const profileIds = Array.from(new Set([...hostIds, ...connectionIds]));
    if (profileIds.length) {

      const profilesRes = await supabase
        .from("profiles")
        .select("user_id,display_name,city,country,avatar_url")
        .in("user_id", profileIds.slice(0, 600));

      if (!profilesRes.error) {
        setProfilesById(mapProfileRows((profilesRes.data ?? []) as unknown[]));
      } else {
        setProfilesById({});
      }
    } else {
      setProfilesById({});
      setHostReferenceTotals({});
    }

    setLoading(false);
  }, [effectivePastOnly]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const { pullY, refreshing } = usePullToRefresh(loadData);

  const memberStatusByEvent = useMemo(() => {
    const map: Record<string, EventMemberRecord> = {};
    myMemberships.forEach((membership) => {
      map[membership.eventId] = membership;
    });
    return map;
  }, [myMemberships]);

  const requestStatusByEvent = useMemo(() => {
    const map: Record<string, EventRequestRecord> = {};
    myRequests.forEach((request) => {
      map[request.eventId] = request;
    });
    return map;
  }, [myRequests]);

  const connectedAttendeesByEvent = useMemo(() => {
    const set = new Set(connectedUserIds);
    const map: Record<string, EventMemberRecord[]> = {};
    if (!set.size) return map;

    allMembers.forEach((member) => {
      if (!(member.status === "host" || member.status === "going" || member.status === "waitlist")) return;
      if (!set.has(member.userId)) return;
      if (!map[member.eventId]) map[member.eventId] = [];
      map[member.eventId].push(member);
    });

    Object.values(map).forEach((list) => {
      list.sort((a, b) => {
        const left = new Date(b.createdAt).getTime();
        const right = new Date(a.createdAt).getTime();
        if (Number.isNaN(left) || Number.isNaN(right)) return 0;
        return left - right;
      });
    });

    return map;
  }, [allMembers, connectedUserIds]);

  const EVENT_TYPES = ["Social", "Workshop", "Festival", "Masterclass", "Competition"] as const;
  const eventTypeOptions = ["all", ...EVENT_TYPES];

  const styleOptions = useMemo(() => {
    const set = new Set<string>([...CORE_DANCE_STYLES]);
    events.forEach((event) => {
      event.styles.forEach((style) => {
        const normalized = style.trim().toLowerCase();
        if (normalized && !CORE_DANCE_STYLES.includes(normalized as typeof CORE_DANCE_STYLES[number])) set.add(normalized);
      });
    });
    return ["all", ...Array.from(set)];
  }, [events]);

  const countryOptions = useMemo(() => {
    return ["all", ...allEventCountries];
  }, [allEventCountries]);

  const cityOptions = useMemo(() => {
    if (countryFilter === "all") return ["all"];
    const set = new Set<string>();
    allEventCities.forEach(({ country, city }) => {
      if (country.toLowerCase() === countryFilter.toLowerCase()) set.add(city);
    });
    return ["all", ...Array.from(set).sort((a, b) => a.localeCompare(b))];
  }, [countryFilter, allEventCities]);

  const effectiveCityFilter = useMemo(() => {
    if (countryFilter === "all" || cityFilter === "all") return "all";
    return cityOptions.some((option) => option.toLowerCase() === cityFilter.toLowerCase()) ? cityFilter : "all";
  }, [cityFilter, cityOptions, countryFilter]);

  const range = useMemo(
    () => resolveDateRange(effectiveDatePreset, effectiveCustomDateFrom, effectiveCustomDateTo),
    [effectiveDatePreset, effectiveCustomDateFrom, effectiveCustomDateTo]
  );

  const debouncedQuery = useDebounce(query, 300);

  const filteredEvents = useMemo(() => {
    const queryText = isAuthenticated ? debouncedQuery.trim().toLowerCase() : "";

    return events.filter((event) => {
      if (!isEventDiscoverable(event.accessType)) return false;
      if (event.coverStatus === "rejected") return false;
      if (modeFilter !== "all" && event.accessType !== modeFilter) return false;
      if (typeFilter !== "all" && event.eventType !== typeFilter) return false;
      if (styleFilter !== "all") {
        const styles = event.styles.map((s) => s.toLowerCase());
        if (styleFilter === "other") {
          const needle = styleText.trim().toLowerCase();
          if (needle && !styles.some((s) => s.includes(needle))) return false;
        } else {
          if (!styles.includes(styleFilter.toLowerCase())) return false;
        }
      }
      if (referencesFilter !== "all") {
        const referenceTotal = Number(hostReferenceTotals[event.hostUserId] ?? 0);
        if (referencesFilter === "has" && referenceTotal <= 0) return false;
        if (referencesFilter === "none" && referenceTotal > 0) return false;
      }
      if (effectiveMyEventsOnly) {
        const isHost = Boolean(meId && event.hostUserId === meId);
        const membershipStatus = memberStatusByEvent[event.id]?.status ?? null;
        const hasMembership = Boolean(
          membershipStatus &&
            membershipStatus !== "left" &&
            membershipStatus !== "not_interested"
        );
        if (effectiveOrganizingOnly) {
          if (!isHost) return false;
        } else if (!isHost && !hasMembership) {
          return false;
        }
      }

      const eventDate = event.startsAt.slice(0, 10);
      if (range.start && eventDate < range.start) return false;
      if (range.end && eventDate > range.end) return false;

      if (myLocationOnly) {
        const cityMatch = myCity && event.city.toLowerCase() === myCity.toLowerCase();
        const countryMatch = myCountry && event.country.toLowerCase() === myCountry.toLowerCase();
        if (!cityMatch && !countryMatch) return false;
      }

      if (countryFilter !== "all" && !event.country.toLowerCase().includes(countryFilter.toLowerCase()) && !countryFilter.toLowerCase().includes(event.country.toLowerCase())) return false;
      if (effectiveCityFilter !== "all" && !event.city.toLowerCase().includes(effectiveCityFilter.toLowerCase()) && !effectiveCityFilter.toLowerCase().includes(event.city.toLowerCase())) return false;

      if (connectionsOnly) {
        const connectedCount = connectedAttendeesByEvent[event.id]?.length ?? 0;
        if (connectedCount === 0) return false;
      }

      if (!queryText) return true;

      const host = profilesById[event.hostUserId];
      const haystack = [
        event.title,
        event.city,
        event.country,
        event.venueName ?? "",
        event.eventType,
        event.styles.join(" "),
        host?.displayName ?? "",
      ]
        .join(" ")
        .toLowerCase();

      return haystack.includes(queryText);
    });
  }, [
    connectedAttendeesByEvent,
    connectionsOnly,
    events,
    isAuthenticated,
    myCity,
    myCountry,
    myLocationOnly,
    effectiveMyEventsOnly,
    effectiveOrganizingOnly,
    profilesById,
    query,
    range.end,
    range.start,
    referencesFilter,
    memberStatusByEvent,
    styleFilter,
    typeFilter,
    countryFilter,
    effectiveCityFilter,
    hostReferenceTotals,
    meId,
    modeFilter,
  ]);

  // "Near me" covers my city and the rest of my country: my city's events come first, then the country's,
  // each by date (before, a Madrid event could sit above tomorrow's Barcelona social under "near Barcelona").
  const orderedEvents = useMemo(() => {
    const homeCity = myLocationOnly ? myCity.trim().toLowerCase() : "";
    return filteredEvents.slice().sort((a, b) => {
      if (homeCity) {
        const aHome = a.city.toLowerCase() === homeCity ? 0 : 1;
        const bHome = b.city.toLowerCase() === homeCity ? 0 : 1;
        if (aHome !== bHome) return aHome - bHome;
      }
      return new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime();
    });
  }, [filteredEvents, myLocationOnly, myCity]);

  const nearLabel = useMemo(() => {
    if (!myLocationOnly || (!myCity && !myCountry)) return "";
    if (myCity && myCountry) {
      const otherCityCount = filteredEvents.filter((event) => event.city.toLowerCase() !== myCity.toLowerCase()).length;
      return otherCityCount > 0 ? ` in ${myCity} & ${myCountry}` : ` in ${myCity}`;
    }
    return ` near ${myCity || myCountry}`;
  }, [filteredEvents, myCity, myCountry, myLocationOnly]);

  const discoverEvents = useMemo(
    () => (isAuthenticated ? orderedEvents : orderedEvents.slice(0, PUBLIC_EVENTS_CAP)),
    [isAuthenticated, orderedEvents]
  );
  const totalEventPages = Math.max(1, Math.ceil(discoverEvents.length / EVENTS_PAGE_SIZE));
  const currentEventsPage = Math.min(eventsPage, totalEventPages);
  const pagedEvents = useMemo(
    () => discoverEvents.slice((currentEventsPage - 1) * EVENTS_PAGE_SIZE, currentEventsPage * EVENTS_PAGE_SIZE),
    [currentEventsPage, discoverEvents]
  );
  const regularEvents = useMemo(
    () => pagedEvents,
    [pagedEvents]
  );
  const activeFiltersCount = useMemo(() => {
    let count = 0;
    if (effectivePastOnly) count += 1;
    if (countryFilter !== "all") count += 1;
    if (effectiveCityFilter !== "all") count += 1;
    if (styleFilter !== "all") count += 1;
    if (referencesFilter !== "all") count += 1;
    if (typeFilter !== "all") count += 1;
    if (modeFilter !== "all") count += 1;
    if (connectionsOnly) count += 1;
    if (datePreset !== "any") count += 1;
    if (isAuthenticated && myLocationOnly) count += 1;
    if (isAuthenticated && query.trim().length > 0) count += 1;
    return count;
  }, [connectionsOnly, countryFilter, datePreset, effectiveCityFilter, effectivePastOnly, isAuthenticated, modeFilter, myLocationOnly, query, referencesFilter, styleFilter, styleText, typeFilter]);

  const setEventsView = useCallback(
    (view: "active" | "past") => {
      const nextParams = new URLSearchParams(searchParams.toString());
      if (view === "past") {
        nextParams.set("view", "past");
      } else if (nextParams.get("view") === "past") {
        nextParams.delete("view");
      }
      const queryString = nextParams.toString();
      router.replace(queryString ? `/events?${queryString}` : "/events", { scroll: false });
    },
    [router, searchParams]
  );

  const resetFilters = useCallback(() => {
    setCountryFilter("all");
    setCityFilter("all");
    setLocationQuery("");
    setStyleFilter("all");
    setReferencesFilter("all");
    setTypeFilter("all");
    setModeFilter("all");
    setConnectionsOnly(false);
    setDatePreset("any");
    setCustomDateFrom("");
    setCustomDateTo("");
    setMyLocationOnly(false);
    setQuery("");
    if (viewForcesPastOnly) {
      const nextParams = new URLSearchParams(searchParams.toString());
      nextParams.delete("view");
      const queryString = nextParams.toString();
      router.replace(queryString ? `/events?${queryString}` : "/events", { scroll: false });
    }
  }, [router, searchParams, viewForcesPastOnly]);

  useEffect(() => {
    setEventsPage(1);
  }, [
    query,
    myLocationOnly,
    connectionsOnly,
    typeFilter,
    modeFilter,
    styleFilter,
    styleText,
    countryFilter,
    cityFilter,
    referencesFilter,
    effectiveDatePreset,
    effectiveCustomDateFrom,
    effectiveCustomDateTo,
    effectivePastOnly,
    effectiveMyEventsOnly,
    effectiveOrganizingOnly,
    isAuthenticated,
  ]);

  const handleCopyEventLink = useCallback(async (eventId: string) => {
    setActionInfo(null);
    setActionError(null);

    const path = `/events/${eventId}`;
    const absolute = typeof window !== "undefined" ? `${window.location.origin}${path}` : path;

    if (await copyText(absolute)) setActionInfo("Event link copied.");
    else setActionInfo(`Copy this link: ${absolute}`);
  }, []);

  const handleResponseAction = useCallback(
    async (
      event: EventRecord,
      action: "interested" | "not_interested" | "join" | "request" | "cancel_request" | "request_sent_to_interested"
    ) => {
      if (!isAuthenticated) {
        router.push(`/auth?next=${encodeURIComponent("/events")}`);
        return;
      }

      const sessionRes = await supabase.auth.getSession();
      const token = sessionRes.data.session?.access_token?.trim() ?? "";
      if (!token) {
        router.push(`/auth?next=${encodeURIComponent("/events")}`);
        return;
      }

      setResponseBusyEventId(event.id);
      setActionError(null);
      setActionInfo(null);

      try {
        async function postEventAction(nextAction: "interested" | "not_interested" | "join" | "request" | "cancel_request") {
          const response = await fetch(`/api/events/${encodeURIComponent(event.id)}/join`, {
            method: "POST",
            headers: {
              authorization: `Bearer ${token}`,
              "content-type": "application/json",
            },
            body: JSON.stringify({ action: nextAction }),
          });

          const json = (await response.json().catch(() => null)) as {
            ok?: boolean;
            error?: string;
            status?: string | null;
            request_id?: string | null;
          } | null;
          if (!response.ok || !json?.ok) {
            throw new Error(json?.error ?? "Could not update response.");
          }
          return json;
        }

        let json: { ok?: boolean; error?: string; status?: string | null; request_id?: string | null } | null;
        if (action === "request_sent_to_interested") {
          await postEventAction("cancel_request");
          json = await postEventAction("interested");
        } else {
          json = await postEventAction(action);
        }

        const nextMembershipStatus: EventMemberRecord["status"] | null =
          action === "join"
            ? json?.status === "waitlist"
              ? "waitlist"
              : "going"
            : action === "request" || action === "cancel_request"
              ? null
              : action === "not_interested"
                ? "not_interested"
                : "interested";

        if (meId) {
          if (nextMembershipStatus) {
            setMyMemberships((prev) =>
              upsertLocalMembership(prev, { eventId: event.id, userId: meId, status: nextMembershipStatus })
            );
          }
          if (action === "request") {
            setMyRequests((prev) =>
              upsertLocalRequest(prev, {
                eventId: event.id,
                requesterId: meId,
                requestId: typeof json?.request_id === "string" ? json.request_id : null,
                status: "pending",
              })
            );
          } else if (action === "cancel_request" || action === "join" || action === "request_sent_to_interested") {
            setMyRequests((prev) => removeLocalRequest(prev, { eventId: event.id, requesterId: meId }));
          }
        }
        setResponseMenuEventId(null);

        if (nextMembershipStatus === "going") setActionInfo("You're joining this event.");
        else if (nextMembershipStatus === "waitlist") setActionInfo("You're on the waitlist for this event.");
        else if (action === "request") setActionInfo("Join request sent.");
        else if (action === "cancel_request") setActionInfo("Request cancelled.");
        else if (action === "request_sent_to_interested") setActionInfo("Marked as interested.");
        else if (action === "not_interested") setActionInfo("Selection cleared.");
        else setActionInfo("Marked as interested.");

      } catch (error) {
        setActionError(error instanceof Error ? toUserMessage(error.message) : "Could not update response.");
      } finally {
        setResponseBusyEventId(null);
      }
    },
    [isAuthenticated, meId, router]
  );

  const dateOptions: Array<{ key: DatePreset; label: string }> = useMemo(() => {
    const base: Array<{ key: DatePreset; label: string }> = [
      { key: "any", label: "Any date" },
      { key: "today", label: "Today" },
      { key: "tomorrow", label: "Tomorrow" },
      { key: "this_weekend", label: "This weekend" },
      { key: "this_week", label: "This week" },
      { key: "next_week", label: "Next week" },
      { key: "this_month", label: "This month" },
    ];
    if (isAuthenticated) base.push({ key: "custom", label: "Custom date range" });
    return base;
  }, [isAuthenticated]);

  const renderEventCard = (event: EventRecord) => {
    const myMembership = memberStatusByEvent[event.id];
    const myRequest = requestStatusByEvent[event.id] ?? null;
    const hero = pickEventHeroUrl(event);
    const fallbackHero = pickEventFallbackHeroUrl(event);

    const connectedMembersRaw = connectedAttendeesByEvent[event.id] ?? [];
    const connectedMembers = Array.from(new Map(connectedMembersRaw.map((row) => [row.userId, row])).values());
    const friendProfiles = connectedMembers.slice(0, 3).map((member) => profilesById[member.userId]).filter(Boolean);
    const friendNames = friendProfiles.map((profile) => profile.displayName);
    const friendCount = connectedMembers.length;
    const friendText = friendSummary(friendNames, friendCount);

    const timeline = getTimelineStatus(event);
    const dateBadge = eventDateBadgeParts(event.startsAt, event.timeZone);
    const rangeLabel = formatEventRangeWithWeekday(event.startsAt, event.endsAt, event.timeZone);
    const startTimeLabel = formatEventStartTime(event.startsAt, event.timeZone);
    const currentResponseState = getResponseStateFromParticipation(myMembership, myRequest);
    const currentResponseLabel = responseLabel(currentResponseState);
    // Public events are public info: show the title to everyone (it's the reason to sign up).
    const eventTitle = event.title;
    const requiresApproval = event.accessType === "request";

    return (
      <article
        key={event.id}
        data-tour="tour-event-card"
        className="relative flex cursor-pointer flex-col overflow-hidden rounded-2xl border border-cyan-300/15 bg-[#121212] shadow-[0_6px_20px_rgba(0,0,0,0.3)] transition hover:-translate-y-0.5 hover:border-cyan-300/30 sm:h-[336px]"
        onClick={() => router.push(`/events/${event.id}`)}
      >
        <Link href={`/events/${event.id}`} className="block">
          <div className="relative h-[120px]">
            <EventHeroImage
              key={`${hero ?? ""}|${fallbackHero ?? ""}`}
              primarySrc={hero}
              fallbackSrc={fallbackHero}
              alt={eventTitle}
              className="h-full w-full object-cover transition duration-700 hover:scale-105"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#121212] via-transparent to-transparent" />

          </div>
        </Link>

        <div className="relative flex flex-1 flex-col p-2">
          <div className="pointer-events-none absolute right-2 top-1 z-10">
            <div className="rounded-xl border border-cyan-300/30 bg-cyan-300/14 px-2 py-1 text-center shadow-[0_8px_20px_rgba(34,211,238,0.12)]">
              <p className="text-[10px] font-semibold tracking-wide text-cyan-100">{dateBadge.weekday}</p>
              <p className="text-[10px] font-semibold tracking-wide text-cyan-100">{dateBadge.month}</p>
              <p className="text-[22px] font-extrabold leading-none text-white">{dateBadge.day}</p>
            </div>
          </div>

          <div className="mb-0.5">
            <p className={cx("mb-0.5 text-[10px] font-semibold uppercase tracking-wide", timeline.textClass)}>
              {timeline.label}
              <span className="ml-1.5 text-white/30">·</span>
              <span className="ml-1.5 text-white/45">{event.eventType}</span>
            </p>
            <Link href={`/events/${event.id}`} className="block min-w-0 pr-[98px]">
              <h2 className="line-clamp-2 text-[15px] font-bold leading-tight text-white sm:min-h-[34px]">{eventTitle}</h2>
            </Link>
            <p className="mt-0.5 truncate text-[11px] font-semibold text-cyan-200/90">
              {rangeLabel}
              {startTimeLabel ? ` • ${startTimeLabel}` : ""}
            </p>
          </div>

          <div>
            <p className="mt-0.5 flex items-center gap-1 text-[13px] text-slate-300">
              <span className="material-symbols-outlined text-[16px] text-cyan-200">location_on</span>
              <span className="truncate">{compactLocation(event, isAuthenticated)}</span>
              {event.styles.length ? (
                <>
                  <span className="text-white/40">·</span>
                  <span className="truncate text-cyan-100/85">{event.styles.slice(0, 2).join(", ")}</span>
                </>
              ) : null}
            </p>

            <div className="mt-1 sm:min-h-[20px]">
              {isAuthenticated ? (
                friendCount > 0 ? (
                  <div className="flex items-center gap-2">
                    <div className="flex -space-x-2">
                      {connectedMembers.slice(0, 3).map((member) => {
                        const profile = profilesById[member.userId];
                        return (
                          <div key={member.id} className="h-7 w-7 overflow-hidden rounded-full border border-[#121212] bg-[#1f2a2f]">
                            {profile?.avatarUrl ? (
                              <img src={profile.avatarUrl} alt={profile.displayName} loading="lazy" className="h-full w-full object-cover" />
                            ) : (
                              <div className="flex h-full w-full items-center justify-center text-[10px] font-bold text-cyan-100">
                                {(profile?.displayName ?? "F").slice(0, 1).toUpperCase()}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    <p className="truncate text-[11px] text-slate-300">{friendText}</p>
                  </div>
                ) : null
              ) : null}
            </div>
          </div>

          <div
            className="mt-auto flex items-center gap-1.5 border-t border-white/10 pt-1"
            onClick={(entry) => entry.stopPropagation()}
          >
            <div className="relative flex-1">
              <button
                type="button"
                onClick={() => {
                  if (!isAuthenticated) {
                    router.push(`/auth?next=${encodeURIComponent(`/events/${event.id}`)}`);
                    return;
                  }
                  if (!currentResponseState && myRequest?.status !== "pending") {
                    void handleResponseAction(event, "interested");
                    return;
                  }
                  setResponseMenuEventId((current) => (current === event.id ? null : event.id));
                }}
                disabled={responseBusyEventId === event.id}
                className={cx(
                  "flex h-[42px] w-full items-center justify-center gap-1 rounded-xl border text-[12px] font-semibold transition",
                  responseButtonTone(currentResponseState),
                  responseBusyEventId === event.id && "cursor-not-allowed opacity-65"
                )}
              >
                <span className="material-symbols-outlined text-[18px]">
                  {responseIcon(currentResponseState)}
                </span>
                {responseBusyEventId === event.id ? "Saving..." : currentResponseLabel}
                {currentResponseState === "interested" || currentResponseState === "request_sent" ? (
                  <span className="material-symbols-outlined text-[16px]">expand_more</span>
                ) : null}
              </button>

              {responseMenuEventId === event.id ? (
                <div className="absolute bottom-[46px] left-0 z-30 w-[260px] rounded-xl border border-white/10 bg-[#202326] p-2 shadow-2xl">
                  <button
                    type="button"
                    onClick={() =>
                      void handleResponseAction(
                        event,
                        requiresApproval && myRequest?.status === "pending"
                          ? "request_sent_to_interested"
                          : "interested"
                      )
                    }
                    className={cx(
                      "flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm",
                      currentResponseState === "interested"
                        ? "bg-cyan-400/14 text-cyan-100"
                        : "text-white hover:bg-white/6"
                    )}
                  >
                    <span className="flex items-center gap-2">
                      <span className="material-symbols-outlined text-[18px]">star</span>
                      Interested
                    </span>
                    {currentResponseState === "interested" ? <span className="text-cyan-200">●</span> : null}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      if (requiresApproval && myRequest?.status === "pending") {
                        void handleResponseAction(event, "cancel_request");
                        return;
                      }
                      void handleResponseAction(event, requiresApproval ? "request" : "join");
                    }}
                    className={cx(
                      "flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm",
                      currentResponseState === "going" || currentResponseState === "waitlist"
                        ? "bg-emerald-400/14 text-emerald-100"
                        : currentResponseState === "request_sent"
                          ? "bg-fuchsia-400/14 text-fuchsia-100"
                        : "text-white hover:bg-white/6"
                    )}
                  >
                      <span className="flex items-center gap-2">
                        <span className="material-symbols-outlined text-[18px]">
                          {requiresApproval && myRequest?.status === "pending" ? "close" : requiresApproval ? "mail" : "check_circle"}
                        </span>
                        {requiresApproval && myRequest?.status === "pending" ? "Cancel request" : requiresApproval ? "Request joining" : "Joining"}
                      </span>
                    {currentResponseState === "going" || currentResponseState === "waitlist" ? (
                      <span className="text-emerald-200">●</span>
                    ) : currentResponseState === "request_sent" ? (
                      <span className="text-fuchsia-200">●</span>
                    ) : null}
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      void handleResponseAction(
                        event,
                        requiresApproval && myRequest?.status === "pending" ? "cancel_request" : "not_interested"
                      )
                    }
                    className={cx(
                      "flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm",
                      "text-white hover:bg-white/6"
                    )}
                  >
                    <span className="flex items-center gap-2">
                      <span className="material-symbols-outlined text-[18px]">cancel</span>
                      Not interested
                    </span>
                  </button>

                  <div className="my-1 h-px bg-white/10" />

                  <Link
                    href={`/events/${event.id}`}
                    className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm text-cyan-100 hover:bg-white/6"
                  >
                    <span className="flex items-center gap-2">
                      <span className="material-symbols-outlined text-[18px]">open_in_new</span>
                      View event details
                    </span>
                    <span className="material-symbols-outlined text-[16px]">arrow_forward</span>
                  </Link>
                </div>
              ) : null}
            </div>

            <div>
              <button
                type="button"
                onClick={() => {
                  void handleCopyEventLink(event.id);
                }}
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-white/8 text-white/85 transition hover:bg-white/12"
                aria-label="Copy event link"
              >
                <span className="material-symbols-outlined text-[20px]">share</span>
              </button>
            </div>
          </div>
        </div>

        {!isAuthenticated ? <div className="absolute inset-y-0 right-0 w-[2px] bg-gradient-to-b from-transparent via-cyan-300/50 to-transparent" /> : null}
      </article>
    );
  };

  if (loading) {
    return <EventsExploreSkeleton />;
  }

  return (
    <div className="min-h-screen bg-[#0A0A0A] text-white">
      <PullToRefreshIndicator pullY={pullY} refreshing={refreshing} />
      <Nav />

      <main className="mx-auto w-full max-w-[1320px] px-4 pb-28 pt-7 sm:pb-12 sm:px-6 lg:px-8" onClick={closeMenus}>
        {!isAuthenticated ? (
          <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h1 data-tour="tour-events-heading" className="text-4xl font-black tracking-tight text-white sm:text-5xl">Events</h1>
              <p className="mt-2 max-w-xl text-sm leading-6 text-white/68">
                Browse public dance events by location and date. Create an account to unlock the full event experience.
              </p>
            </div>
            <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center sm:justify-end">
              <p className="whitespace-nowrap text-[12px] text-white/40 sm:order-first">
                Showing <span className="font-semibold text-white/70">{discoverEvents.length}</span>{" "}
                {effectivePastOnly ? "past events" : "events"}
              </p>
              <div className="flex items-center gap-2">
              <label className="group relative flex-1 sm:flex-none">
                <span className="material-symbols-outlined pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[16px] text-white/35 transition-colors group-focus-within:text-cyan-300">
                  search
                </span>
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search events, cities, venues..."
                  className="h-10 w-full rounded-full border border-white/10 bg-white/[0.05] pl-9 pr-3 text-[13px] text-white/90 outline-none placeholder:text-white/35 transition focus:border-[#00F5FF]/50 focus:ring-1 focus:ring-[#00F5FF]/25 sm:w-[220px]"
                />
              </label>
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); setFiltersOpen((v) => !v); }}
                aria-label="Open event filters"
                className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-full bg-[#00F5FF] px-4 text-sm font-bold text-[#0A0A0A] transition hover:opacity-90"
              >
                <span className="material-symbols-outlined text-[16px]">tune</span>
                Filters{activeFiltersCount ? ` (${activeFiltersCount})` : ""}
              </button>
              </div>
            </div>
          </div>
        ) : null}

        {/* Mobile header row: auto text + two equal buttons — authenticated only */}
        <div className={cx("mb-4 flex items-center gap-2 sm:hidden", !isAuthenticated && "hidden")}>
          {/* Say where: "Filters (1)" alone didn't tell that the list is only near you. */}
          <p className="min-w-0 truncate text-[12px] text-white/40">
            <span className="font-semibold text-white/70">{discoverEvents.length}</span>{" "}
            {effectivePastOnly ? "past events" : discoverEvents.length === 1 ? "event" : "events"}
            {nearLabel}
          </p>
          {isAuthenticated ? (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); router.push("/events/new"); }}
              className="flex h-10 flex-1 items-center justify-center gap-1 rounded-full text-xs font-bold text-[#071116] transition hover:opacity-90" style={{ backgroundImage: "linear-gradient(90deg,#00F5FF 0%,#FF00FF 100%)" }}
            >
              <span className="material-symbols-outlined text-[16px]">add</span>
              Create
            </button>
          ) : null}
          <div className="relative flex-1">
            <button
              type="button"
              onClick={(event) => { event.stopPropagation(); setFiltersOpen((value) => !value); }}
              aria-label="Open event filters"
              className={cx(
                "flex h-10 w-full items-center justify-center gap-1.5 rounded-full border text-xs font-semibold transition",
                activeFiltersCount
                  ? "border-white/20 bg-white/[0.07] text-white"
                  : "border-white/15 bg-white/[0.04] text-white/60 hover:text-white"
              )}
            >
              <span className="material-symbols-outlined text-[16px]">tune</span>
              Filters{activeFiltersCount ? ` (${activeFiltersCount})` : ""}
            </button>
            {activeFiltersCount ? (
              <span className="pointer-events-none absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-white text-[9px] font-bold text-black">{activeFiltersCount}</span>
            ) : null}
          </div>
        </div>

        {/* Desktop header row — authenticated only; anon gets search/filters in the title row above */}
        <header className={cx("mb-4 hidden items-center justify-between gap-2 sm:flex", !isAuthenticated && "!hidden")}>
          <div />
          <div className="flex min-w-0 items-center gap-2">
            {isAuthenticated && (myCity || myCountry) ? (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); setMyLocationOnly((v) => !v); }}
                className={cx(
                  "hidden shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition sm:inline-flex",
                  myLocationOnly
                    ? "border-cyan-300/40 bg-cyan-300/15 text-cyan-300"
                    : "border-white/10 text-white/40 hover:text-white/70"
                )}
              >
                <span className="material-symbols-outlined text-[13px]">my_location</span>
                My location
              </button>
            ) : null}
            <label className="group relative">
              <span className="material-symbols-outlined pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[16px] text-white/35 transition-colors group-focus-within:text-cyan-300">
                search
              </span>
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search events, cities, venues..."
                className="h-10 w-[260px] rounded-full border border-white/10 bg-white/[0.05] pl-9 pr-3 text-[13px] text-white/90 outline-none placeholder:text-white/35 transition focus:border-[#00F5FF]/50 focus:ring-1 focus:ring-[#00F5FF]/25"
              />
            </label>
            {isAuthenticated ? (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); router.push("/events/new"); }}
                className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-full px-5 text-[13px] font-bold text-[#071116] transition hover:opacity-90" style={{ backgroundImage: "linear-gradient(90deg,#00F5FF 0%,#FF00FF 100%)" }}
              >
                <span className="material-symbols-outlined text-[16px]">add</span>
                Create Event
              </button>
            ) : null}
            <button
              type="button"
              data-tour="tour-events-filters"
              onClick={(event) => { event.stopPropagation(); setFiltersOpen((value) => !value); }}
              aria-label="Open event filters"
              className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-full bg-[#00F5FF] px-4 text-sm font-bold text-[#0A0A0A] transition hover:opacity-90"
            >
              <span className="material-symbols-outlined text-[16px]">tune</span>
              Filters{activeFiltersCount ? ` (${activeFiltersCount})` : ""}
            </button>
          </div>
        </header>

        <p className="mt-3 mb-2 hidden text-right text-[12px] text-white/40 sm:block">
          Showing <span className="font-semibold text-white/70">{discoverEvents.length}</span> {effectivePastOnly ? "past events" : "events"}
          {nearLabel}
        </p>

        {false ? (
          <section className="mb-5 rounded-2xl border border-white/10 bg-white/[0.03] p-4 sm:p-5">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-end">
              <div className="flex-1">
                <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-white/45">Quick filters</p>
                <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  <label className="block text-sm font-semibold text-white/88">
                    Country
                    <div className="relative mt-2">
                      <select
                        value={countryFilter === "all" ? "" : countryFilter}
                        onChange={(event) => {
                          setCountryFilter(event.target.value || "all");
                          setCityFilter("all");
                        }}
                        className="w-full appearance-none rounded-xl border border-white/10 bg-[#1B1B1B] px-4 py-3 text-sm text-white/90 outline-none focus:border-[#00F5FF]/60 focus:ring-1 focus:ring-[#00F5FF]/30"
                      >
                        <option value="">Any country</option>
                        {countryOptions.filter((option) => option !== "all").map((option) => (
                          <option key={option} value={option}>
                            {option}
                          </option>
                        ))}
                      </select>
                      <span className="material-symbols-outlined pointer-events-none absolute right-3 top-3 text-[20px] text-white/40">
                        expand_more
                      </span>
                    </div>
                  </label>

                  <label className="block text-sm font-semibold text-white/88">
                    City
                    <div className="relative mt-2">
                      <select
                        value={effectiveCityFilter === "all" ? "" : effectiveCityFilter}
                        onChange={(event) => setCityFilter(event.target.value || "all")}
                        disabled={cityOptions.filter((option) => option !== "all").length === 0}
                        className="w-full appearance-none rounded-xl border border-white/10 bg-[#1B1B1B] px-4 py-3 text-sm text-white/90 outline-none focus:border-[#00F5FF]/60 focus:ring-1 focus:ring-[#00F5FF]/30 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <option value="">{countryFilter === "all" ? "Any city" : "Any city in country"}</option>
                        {cityOptions.filter((option) => option !== "all").map((option) => (
                          <option key={option} value={option}>
                            {option}
                          </option>
                        ))}
                      </select>
                      <span className="material-symbols-outlined pointer-events-none absolute right-3 top-3 text-[20px] text-white/40">
                        expand_more
                      </span>
                    </div>
                  </label>

                  <label className="block text-sm font-semibold text-white/88">
                    Date
                    <div className="relative mt-2">
                      <select
                        value={datePreset}
                        onChange={(event) => setDatePreset((event.target.value as DatePreset) || "any")}
                        className="w-full appearance-none rounded-xl border border-white/10 bg-[#1B1B1B] px-4 py-3 text-sm text-white/90 outline-none focus:border-[#00F5FF]/60 focus:ring-1 focus:ring-[#00F5FF]/30"
                      >
                        {dateOptions.map((option) => (
                          <option key={option.key} value={option.key}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                      <span className="material-symbols-outlined pointer-events-none absolute right-3 top-3 text-[20px] text-white/40">
                        expand_more
                      </span>
                    </div>
                  </label>

                  <div className="flex flex-col justify-end">
                    <button
                      type="button"
                      onClick={resetFilters}
                      aria-label="Reset event search"
                      className="inline-flex h-[50px] items-center justify-center rounded-xl border border-white/10 bg-white/5 px-4 text-sm font-semibold text-white/85 transition hover:border-white/25 hover:bg-white/8"
                    >
                      Clear filters
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </section>
        ) : null}

        {filtersOpen ? (
          <div className="fixed inset-0 z-[80]">
            <button aria-label="Close filters" className="absolute inset-0 bg-black/60" onClick={() => setFiltersOpen(false)} type="button" />

            <aside className="absolute right-0 top-0 flex h-full w-full max-w-md flex-col border-l border-white/10 bg-[#0A0A0A] shadow-2xl" onClick={(e) => e.stopPropagation()}>
              <div className="flex items-center justify-between border-b border-white/10 px-6 py-5">
                <h2 className="text-2xl font-bold tracking-tight text-white">Filter Events</h2>
                <button
                  type="button"
                  onClick={() => setFiltersOpen(false)}
                  className="rounded-full p-2 text-white/50 transition hover:bg-white/10 hover:text-white"
                  aria-label="Close filters"
                >
                  <span className="material-symbols-outlined text-[22px]">close</span>
                </button>
              </div>

              <div className="flex-1 space-y-7 overflow-y-auto px-6 py-6 pb-36">
                <section className="space-y-4">
                  <h3 className="text-xs font-bold uppercase tracking-[0.12em] text-[#00F5FF]">Location</h3>

                  {/* "Near me" was on by default but nowhere to be seen here (only the "(1)" on the button). */}
                  {isAuthenticated && (myCity || myCountry) ? (
                    <label className="flex cursor-pointer items-center gap-3">
                      <input
                        type="checkbox"
                        checked={myLocationOnly}
                        onChange={(event) => setMyLocationOnly(event.target.checked)}
                        className="h-5 w-5 rounded border-white/20 bg-transparent accent-[#00F5FF]"
                      />
                      <span className="text-sm font-semibold text-white/85">Near {myCity || myCountry}</span>
                    </label>
                  ) : null}

                  {/* Selected location badge */}
                  {(countryFilter !== "all" || cityFilter !== "all") ? (
                    <div className="flex items-center gap-2 rounded-xl border border-cyan-300/25 bg-cyan-300/10 px-3 py-2">
                      <span className="material-symbols-outlined text-[16px] text-cyan-300">location_on</span>
                      <span className="flex-1 truncate text-sm font-semibold text-cyan-100">
                        {effectiveCityFilter !== "all" ? `${effectiveCityFilter}, ${countryFilter}` : countryFilter}
                      </span>
                      <button aria-label="Close"
                        type="button"
                        onClick={() => { setCountryFilter("all"); setCityFilter("all"); setLocationQuery(""); }}
                        className="text-white/40 hover:text-white"
                      >
                        <span className="material-symbols-outlined text-[16px]">close</span>
                      </button>
                    </div>
                  ) : null}

                  {/* Location search — uses Mapbox (same as event creation) for consistent city/country strings */}
                  <MapboxLocationSearch
                    value={locationQuery}
                    onChange={setLocationQuery}
                    onSelect={(result: MapboxPlaceResult) => {
                      setCountryFilter(result.country);
                      setCityFilter(result.city || "all");
                      setLocationQuery(result.city ? `${result.city}, ${result.country}` : result.country);
                    }}
                    onClear={() => { setCountryFilter("all"); setCityFilter("all"); setLocationQuery(""); }}
                    placeholder="Search by city or country..."
                    inputClassName="bg-[#1B1B1B] border-white/10 focus:border-[#00F5FF]/60 focus:ring-1 focus:ring-[#00F5FF]/30"
                  />
                </section>

                <section className="space-y-3">
                  <h3 className="text-xs font-bold uppercase tracking-[0.12em] text-[#00F5FF]">Date</h3>
                  <div className="flex flex-wrap gap-x-5 gap-y-3">
                    {dateOptions.filter((o) => o.key !== "any").map((option) => {
                      const selected = effectiveDatePreset === option.key;
                      return (
                        <button key={option.key} type="button" onClick={() => setDatePreset(option.key)} className="flex items-center gap-2.5 text-left">
                          <span className={cx("flex h-5 w-5 shrink-0 items-center justify-center rounded border transition", selected ? "border-[#00F5FF] bg-[#00F5FF]/20" : "border-white/25 bg-white/5")}>
                            {selected && <span className="block h-2.5 w-2.5 rounded-sm bg-[#00F5FF]" />}
                          </span>
                          <span className={cx("text-sm font-semibold transition", selected ? "text-white" : "text-white/60")}>{option.label}</span>
                        </button>
                      );
                    })}
                  </div>
                  {effectiveDatePreset === "custom" ? (
                    <div className="grid grid-cols-2 gap-3 pt-1">
                      <label className="text-sm font-semibold text-white/90">
                        From
                        <input type="date" value={customDateFrom} onChange={(e) => setCustomDateFrom(e.target.value)} className="mt-2 w-full rounded-xl border border-white/10 bg-[#1B1B1B] px-4 py-3 text-sm text-white/90 outline-none focus:border-[#00F5FF]/60 focus:ring-1 focus:ring-[#00F5FF]/30" />
                      </label>
                      <label className="text-sm font-semibold text-white/90">
                        To
                        <input type="date" value={customDateTo} onChange={(e) => setCustomDateTo(e.target.value)} className="mt-2 w-full rounded-xl border border-white/10 bg-[#1B1B1B] px-4 py-3 text-sm text-white/90 outline-none focus:border-[#00F5FF]/60 focus:ring-1 focus:ring-[#00F5FF]/30" />
                      </label>
                    </div>
                  ) : null}
                </section>

                <section className="space-y-3">
                  <h3 className="text-xs font-bold uppercase tracking-[0.12em] text-[#00F5FF]">Event Mode</h3>
                  <div className="flex flex-wrap gap-x-5 gap-y-3">
                    {([{ key: "public", label: "Public Event" }, { key: "request", label: "Private Event" }] as const).map((option) => {
                      const selected = modeFilter === option.key;
                      return (
                        <button key={option.key} type="button" onClick={() => setModeFilter(option.key)} className="flex items-center gap-2.5 text-left">
                          <span className={cx("flex h-5 w-5 shrink-0 items-center justify-center rounded border transition", selected ? "border-[#00F5FF] bg-[#00F5FF]/20" : "border-white/25 bg-white/5")}>
                            {selected && <span className="block h-2.5 w-2.5 rounded-sm bg-[#00F5FF]" />}
                          </span>
                          <span className={cx("text-sm font-semibold transition", selected ? "text-white" : "text-white/60")}>{option.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </section>

                <section className="space-y-3">
                  <h3 className="text-xs font-bold uppercase tracking-[0.12em] text-[#00F5FF]">Event Type</h3>
                  <div className="flex flex-wrap gap-x-5 gap-y-3">
                    {eventTypeOptions.filter((o) => o !== "all").map((option) => {
                      const selected = typeFilter === option;
                      const label = option;
                      return (
                        <button key={option} type="button" onClick={() => setTypeFilter(option)} className="flex items-center gap-2.5 text-left">
                          <span className={cx("flex h-5 w-5 shrink-0 items-center justify-center rounded border transition", selected ? "border-[#00F5FF] bg-[#00F5FF]/20" : "border-white/25 bg-white/5")}>
                            {selected && <span className="block h-2.5 w-2.5 rounded-sm bg-[#00F5FF]" />}
                          </span>
                          <span className={cx("text-sm font-semibold transition", selected ? "text-white" : "text-white/60")}>{label}</span>
                        </button>
                      );
                    })}
                  </div>
                </section>

                <section className="space-y-3">
                  <h3 className="text-xs font-bold uppercase tracking-[0.12em] text-[#00F5FF]">Dance Styles</h3>
                  <div className="flex flex-wrap gap-x-5 gap-y-3">
                    {styleOptions.filter((o) => o !== "all").map((option) => {
                      const selected = styleFilter === option;
                      const label = option.charAt(0).toUpperCase() + option.slice(1).toLowerCase();
                      return (
                        <button key={option} type="button" onClick={() => { setStyleFilter(option); setStyleText(""); }} className="flex items-center gap-2.5 text-left">
                          <span className={cx("flex h-5 w-5 shrink-0 items-center justify-center rounded border transition", selected ? "border-[#00F5FF] bg-[#00F5FF]/20" : "border-white/25 bg-white/5")}>
                            {selected && <span className="block h-2.5 w-2.5 rounded-sm bg-[#00F5FF]" />}
                          </span>
                          <span className={cx("text-sm font-semibold transition", selected ? "text-white" : "text-white/60")}>{label}</span>
                        </button>
                      );
                    })}
                    <button type="button" onClick={() => { setStyleFilter("other"); setStyleText(""); }} className="flex items-center gap-2.5 text-left">
                      <span className={cx("flex h-5 w-5 shrink-0 items-center justify-center rounded border transition", styleFilter === "other" ? "border-[#00F5FF] bg-[#00F5FF]/20" : "border-white/25 bg-white/5")}>
                        {styleFilter === "other" && <span className="block h-2.5 w-2.5 rounded-sm bg-[#00F5FF]" />}
                      </span>
                      <span className={cx("text-sm font-semibold transition", styleFilter === "other" ? "text-white" : "text-white/60")}>Other</span>
                    </button>
                  </div>
                  {styleFilter === "other" && (
                    <input
                      value={styleText}
                      onChange={(e) => setStyleText(e.target.value)}
                      placeholder="Search style (e.g. Hip Hop)"
                      className="w-full rounded-xl border border-white/15 bg-black/20 px-3 py-2 text-sm text-white placeholder:text-slate-600 focus:border-cyan-300/50 focus:outline-none"
                    />
                  )}
                </section>

                <section className="space-y-3">
                  <h3 className="text-xs font-bold uppercase tracking-[0.12em] text-[#00F5FF]">References</h3>
                  <p className="text-[11px] text-white/45">Filter by whether the event organizer already has reference history.</p>
                  <div className="flex flex-wrap gap-x-5 gap-y-3">
                    {([{ key: "has", label: "Has references" }] as const).map((option) => {
                      const selected = referencesFilter === option.key;
                      return (
                        <button key={option.key} type="button" onClick={() => setReferencesFilter(option.key)} className="flex items-center gap-2.5 text-left">
                          <span className={cx("flex h-5 w-5 shrink-0 items-center justify-center rounded border transition", selected ? "border-[#00F5FF] bg-[#00F5FF]/20" : "border-white/25 bg-white/5")}>
                            {selected && <span className="block h-2.5 w-2.5 rounded-sm bg-[#00F5FF]" />}
                          </span>
                          <span className={cx("text-sm font-semibold transition", selected ? "text-white" : "text-white/60")}>{option.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </section>

                {isAuthenticated ? (
                  <section className="space-y-3">
                    <h3 className="text-xs font-bold uppercase tracking-[0.12em] text-[#00F5FF]">Network</h3>
                    <div className="flex flex-wrap gap-x-5 gap-y-3">
                      {([{ key: "friends", label: "Friends going" }] as const).map((option) => {
                        const selected = connectionsOnly;
                        return (
                          <button key={option.key} type="button" onClick={() => setConnectionsOnly(option.key === "friends")} className="flex items-center gap-2.5 text-left">
                            <span className={cx("flex h-5 w-5 shrink-0 items-center justify-center rounded border transition", selected ? "border-[#00F5FF] bg-[#00F5FF]/20" : "border-white/25 bg-white/5")}>
                              {selected && <span className="block h-2.5 w-2.5 rounded-sm bg-[#00F5FF]" />}
                            </span>
                            <span className={cx("text-sm font-semibold transition", selected ? "text-white" : "text-white/60")}>{option.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                ) : null}

                {isAuthenticated ? (
                  <section className="space-y-3">
                    <h3 className="text-xs font-bold uppercase tracking-[0.12em] text-[#00F5FF]">Event Timeline</h3>
                    <div className="flex flex-wrap gap-x-5 gap-y-3">
                      {([{ key: "active", label: "Active events" }, { key: "past", label: "Past events" }] as const).map((option) => {
                        const selected = option.key === "past" ? effectivePastOnly : !effectivePastOnly;
                        return (
                          <button key={option.key} type="button" onClick={() => setEventsView(option.key)} className="flex items-center gap-2.5 text-left">
                            <span className={cx("flex h-5 w-5 shrink-0 items-center justify-center rounded border transition", selected ? "border-[#00F5FF] bg-[#00F5FF]/20" : "border-white/25 bg-white/5")}>
                              {selected && <span className="block h-2.5 w-2.5 rounded-sm bg-[#00F5FF]" />}
                            </span>
                            <span className={cx("text-sm font-semibold transition", selected ? "text-white" : "text-white/60")}>{option.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                ) : null}

              </div>

              <div className="absolute inset-x-0 bottom-0 flex items-center gap-4 border-t border-white/10 bg-[#0A0A0A]/95 px-6 py-4 backdrop-blur">
                <button
                  type="button"
                  onClick={resetFilters}
                  className="text-sm font-bold text-white/50 underline decoration-2 underline-offset-4 hover:text-white"
                >
                  Clear all
                </button>
                <button
                  type="button"
                  onClick={() => setFiltersOpen(false)}
                  className="flex h-12 flex-1 items-center justify-center gap-2 rounded-xl text-sm font-extrabold text-[#0A0A0A] shadow-[0_0_24px_rgba(13,245,255,0.25)] transition hover:scale-[1.01]"
                  style={{ backgroundImage: "linear-gradient(90deg,#00F5FF 0%,#FF00FF 100%)" }}
                >
                  <span className="material-symbols-outlined text-[18px]">search</span>
                  Show Events
                </button>
              </div>
            </aside>
          </div>
        ) : null}

        {error ? (
          <div className="mb-4 rounded-2xl border border-rose-400/35 bg-rose-500/10 px-4 py-3 text-sm text-rose-100">{error}</div>
        ) : null}
        {actionError ? (
          <div className="mb-4 rounded-2xl border border-rose-400/35 bg-rose-500/10 px-4 py-3 text-sm text-rose-100">{actionError}</div>
        ) : null}
        {effectivePastOnly || effectiveMyEventsOnly ? (
          <div className="mb-4 rounded-2xl border border-cyan-300/35 bg-cyan-300/10 px-4 py-3 text-sm text-cyan-50">
            {effectivePastOnly
              ? "Showing past published events."
              : effectiveOrganizingOnly
                ? "Showing only events you organize."
                : "Showing only your events (hosted or joined)."}
          </div>
        ) : null}

        {loading ? (
          <div className="animate-pulse">
            <EventsCardsSkeleton />
          </div>
        ) : discoverEvents.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <svg width="120" height="120" viewBox="0 0 120 120" fill="none" xmlns="http://www.w3.org/2000/svg" className="mb-6 opacity-90">
              {/* Calendar back page */}
              <rect x="18" y="28" width="76" height="72" rx="10" fill="#1e3a5f" opacity="0.6" transform="rotate(-6 18 28)" />
              {/* Calendar main body */}
              <rect x="16" y="30" width="76" height="72" rx="10" fill="#2563eb" />
              {/* Calendar header */}
              <rect x="16" y="30" width="76" height="22" rx="10" fill="#1d4ed8" />
              <rect x="16" y="44" width="76" height="8" fill="#1d4ed8" />
              {/* Grid lines */}
              <rect x="26" y="62" width="10" height="8" rx="2" fill="#93c5fd" opacity="0.5" />
              <rect x="42" y="62" width="10" height="8" rx="2" fill="#93c5fd" opacity="0.5" />
              <rect x="58" y="62" width="10" height="8" rx="2" fill="#93c5fd" opacity="0.5" />
              <rect x="74" y="62" width="10" height="8" rx="2" fill="#93c5fd" opacity="0.5" />
              <rect x="26" y="76" width="10" height="8" rx="2" fill="#93c5fd" opacity="0.35" />
              <rect x="42" y="76" width="10" height="8" rx="2" fill="#93c5fd" opacity="0.35" />
              <rect x="58" y="76" width="10" height="8" rx="2" fill="#93c5fd" opacity="0.35" />
              <rect x="74" y="76" width="10" height="8" rx="2" fill="#93c5fd" opacity="0.35" />
              <rect x="26" y="90" width="10" height="8" rx="2" fill="#93c5fd" opacity="0.2" />
              <rect x="42" y="90" width="10" height="8" rx="2" fill="#93c5fd" opacity="0.2" />
              {/* Ring left */}
              <circle cx="38" cy="30" r="6" fill="none" stroke="#f9a8d4" strokeWidth="3" />
              <circle cx="38" cy="24" r="3" fill="#1e293b" />
              {/* Ring right */}
              <circle cx="70" cy="30" r="6" fill="none" stroke="#f9a8d4" strokeWidth="3" />
              <circle cx="70" cy="24" r="3" fill="#1e293b" />
            </svg>
            <p className="text-base font-semibold text-white/60">
              {effectivePastOnly ? "No past events match your filters." : "No events found for these filters."}
            </p>
            <p className="mt-1 text-sm text-white/35">Try adjusting or clearing your filters.</p>
            <button
              type="button"
              onClick={resetFilters}
              aria-label="Reset event search"
              className="mt-5 rounded-full border border-white/15 bg-white/6 px-5 py-2 text-sm font-semibold text-white/70 transition hover:bg-white/10 hover:text-white"
            >
              Clear filters
            </button>
          </div>
        ) : (
          <div className="animate-fade-in space-y-4">
            {regularEvents.length ? (
              <>
                <section className="animate-fade-in-grid grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {regularEvents.map((event) => renderEventCard(event))}
                  {Array.from({ length: (3 - (regularEvents.length % 3)) % 3 }).map((_, i) => (
                    <div key={`event-pad-${i}`} className="hidden lg:block" aria-hidden="true" />
                  ))}
                </section>

                {!isAuthenticated && orderedEvents.length > discoverEvents.length ? (
                  <div className="relative overflow-hidden rounded-2xl border border-cyan-300/18 bg-[linear-gradient(180deg,rgba(16,22,30,0.94),rgba(10,10,10,0.99))] px-5 py-8">
                    <div className="pointer-events-none absolute inset-x-0 top-0 h-16 bg-gradient-to-b from-[#0A0A0A] via-[#0A0A0A]/88 to-transparent" />
                    <div className="relative flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                      <div className="max-w-2xl">
                        <p className="text-lg font-bold text-white">Create an account to keep exploring events</p>
                        <p className="mt-1 text-sm leading-6 text-white/62">
                          Sign up to continue browsing the full event feed, save interests, and unlock personalized discovery.
                        </p>
                      </div>
                      <Link
                        href="/auth?mode=signup"
                        className="inline-flex items-center justify-center rounded-full bg-[#00F5FF] px-5 py-2.5 text-sm font-bold text-[#0A0A0A] transition hover:opacity-90"
                      >
                        Create an account
                      </Link>
                    </div>
                  </div>
                ) : null}

                <PaginationControls
                  page={currentEventsPage}
                  totalPages={totalEventPages}
                  totalItems={discoverEvents.length}
                  pageSize={EVENTS_PAGE_SIZE}
                  itemLabel="events"
                  onPageChange={(page) => setEventsPage(Math.max(1, Math.min(page, totalEventPages)))}
                />
              </>
            ) : null}
          </div>
        )}
      </main>

      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-20 h-24 bg-gradient-to-t from-[#0A0A0A] via-[#0A0A0A]/85 to-transparent" />
      {actionInfo ? (
        <div className="fixed bottom-5 right-5 z-[80] max-w-sm rounded-2xl border border-cyan-300/35 bg-[#0f1a1f]/95 px-4 py-3 text-sm text-cyan-50 shadow-[0_14px_40px_rgba(0,0,0,0.42)] backdrop-blur [overflow-wrap:anywhere] select-text max-sm:left-4 max-sm:right-4 max-sm:bottom-[calc(env(safe-area-inset-bottom)+5.5rem)]">
          {actionInfo}
        </div>
      ) : null}

    </div>
  );
}

export default function EventsExplorePage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#0A0A0A] text-white">
          <Nav />
          <main className="mx-auto w-full max-w-[1320px] px-4 pb-28 pt-7 sm:pb-12 sm:px-6 lg:px-8">
            <div className="space-y-4">
              <section className="border-b border-white/6 pb-4">
                <div className="no-scrollbar mx-auto flex w-full max-w-[560px] items-center gap-3 overflow-x-auto pb-1 sm:justify-center sm:gap-8">
                  {Array.from({ length: 4 }).map((_, index) => (
                    <div
                      key={`events-tab-sk-${index}`}
                      className="h-11 w-28 shrink-0 animate-pulse rounded-full border border-white/10 bg-white/5"
                    />
                  ))}
                </div>
              </section>
              <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="h-5 w-28 animate-pulse rounded bg-white/10" />
                  <div className="h-10 w-28 animate-pulse rounded-full border border-white/10 bg-white/5" />
                  <div className="h-10 w-28 animate-pulse rounded-full border border-white/10 bg-white/5" />
                </div>
                <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
                  <div className="h-11 w-full animate-pulse rounded-full border border-white/10 bg-white/5 lg:w-[320px]" />
                  <div className="h-11 w-full animate-pulse rounded-full bg-[#00F5FF]/80 sm:w-[144px]" />
                </div>
              </div>
              <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {Array.from({ length: 12 }).map((_, index) => (
                  <div
                    key={`event-fallback-card-sk-${index}`}
                    className="overflow-hidden rounded-2xl border border-white/10 bg-[#121212] animate-pulse"
                  >
                    <div className="h-44 bg-white/5" />
                    <div className="space-y-3 p-4">
                      <div className="h-4 w-20 rounded bg-white/10" />
                      <div className="h-5 w-11/12 rounded bg-white/10" />
                      <div className="h-4 w-2/3 rounded bg-white/10" />
                    </div>
                  </div>
                ))}
              </section>
            </div>
          </main>
        </div>
      }
    >
      <EventsExplorePageContent />
    </Suspense>
  );
}
