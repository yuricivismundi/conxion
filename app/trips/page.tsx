"use client";

import { paidUpgradeHint } from "@/lib/billing/early-access";
import { useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import ConfirmationDialog from "@/components/ConfirmationDialog";
import Nav from "@/components/Nav";
import ActivityLimitPill from "@/components/activity/ActivityLimitPill";
import PaginationControls from "@/components/PaginationControls";
import SearchableMobileSelect from "@/components/SearchableMobileSelect";
import { getBillingAccountState } from "@/lib/billing/account-state";
import { getPlanLimits } from "@/lib/billing/limits";
import { FALLBACK_GRADIENT, getTripHeroFallbackUrl, getTripHeroStorageFolderUrl, getTripHeroStorageUrl } from "@/lib/city-hero-images";
import {
  getCachedCitiesOfCountry,
  getCachedCountriesAll,
  getCitiesOfCountry,
  getCountriesAll,
  type CountryEntry,
} from "@/lib/country-city-client";
import { TRAVEL_INTENT_REASON_OPTIONS, travelIntentReasonLabel } from "@/lib/trips/join-reasons";
import { supabase } from "@/lib/supabase/client";

type TripRow = {
  id?: string;
  destination_city?: string | null;
  destination_country?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  purpose?: string | null;
  status?: string | null;
  note?: string | null;
  created_at?: string | null;
};

type TripItem = {
  id: string;
  destinationCity: string;
  destinationCountry: string;
  startDate: string;
  endDate: string;
  purpose: string;
  status: string;
  note: string;
  createdAt: string | null;
  activeRequestCount: number;
};

type TripFormState = {
  destinationCity: string;
  destinationCountry: string;
  startDate: string;
  endDate: string;
  purpose: string;
  note: string;
};

type TripStatusFilter = "active" | "past" | "all";

const DEFAULT_TRIP_PURPOSES = TRAVEL_INTENT_REASON_OPTIONS.map((option) => option.label);
const TRIPS_PAGE_SIZE = 25;

const EMPTY_TRIP_FORM: TripFormState = {
  destinationCity: "",
  destinationCountry: "",
  startDate: "",
  endDate: "",
  purpose: "Festival / Event",
  note: "",
};

/** A trip still marked active in the database but already over (June trip in December) is past, not "live". */
function isTripLive(trip: { status: string; endDate: string }) {
  if (trip.status !== "active") return false;
  if (!trip.endDate) return true;
  const now = new Date();
  const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  return trip.endDate.slice(0, 10) >= todayKey;
}

function formatDateCompact(value: string | null | undefined) {
  if (!value) return "TBD";
  const [year, month, day] = value.split("-").map((part) => Number.parseInt(part, 10));
  if (!year || !month || !day) return value;
  return `${day}.${month}.${year}`;
}

function isThisUtcMonth(value: string | null | undefined) {
  if (!value) return false;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return false;
  const now = new Date();
  return parsed.getUTCFullYear() === now.getUTCFullYear() && parsed.getUTCMonth() === now.getUTCMonth();
}

function mapTripRows(rows: TripRow[]): TripItem[] {
  return rows
    .map((row) => {
      const id = row.id ?? "";
      if (!id) return null;
      return {
        id,
        destinationCity: row.destination_city ?? "",
        destinationCountry: row.destination_country ?? "",
        startDate: row.start_date ?? "",
        endDate: row.end_date ?? "",
        purpose: travelIntentReasonLabel(row.purpose),
        status: row.status ?? "active",
        note: row.note ?? "",
        createdAt: row.created_at ?? null,
        activeRequestCount: 0,
      } satisfies TripItem;
    })
    .filter((trip): trip is TripItem => Boolean(trip))
    .sort((a, b) => (a.startDate || "").localeCompare(b.startDate || ""));
}

function isCompatColumnError(message: string) {
  const text = message.toLowerCase();
  return text.includes("column") || text.includes("schema cache") || text.includes("note");
}

function tripSaveErrorText(error: { code?: string; message: string }, city: string) {
  if (error.code === "23505" || error.message.includes("trips_no_duplicate_per_user")) {
    return `You already have a trip to ${city || "this place"} on these dates. Pick other dates, or edit that trip.`;
  }
  return error.message;
}

function trimForm(form: TripFormState): TripFormState {
  return {
    destinationCity: form.destinationCity.trim(),
    destinationCountry: form.destinationCountry.trim(),
    startDate: form.startDate,
    endDate: form.endDate,
    purpose: form.purpose.trim() || "Trip",
    note: form.note.trim(),
  };
}

export default function TripsPage({ onCanCreate, externalQuery, externalStatusFilter, externalPurposeFilter, onLimitInfo, onPurposeOptions }: { onCanCreate?: (can: boolean) => void; externalQuery?: string; externalStatusFilter?: TripStatusFilter; externalPurposeFilter?: string; onLimitInfo?: (info: { current: number; limit: number | null; isMonthly: boolean }) => void; onPurposeOptions?: (opts: string[]) => void } = {}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const embeddedInActivity = pathname?.startsWith("/activity") ?? false;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [trips, setTrips] = useState<TripItem[]>([]);
  const [userId, setUserId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [createBusy, setCreateBusy] = useState(false);
  const [deleteBusyId, setDeleteBusyId] = useState<string | null>(null);
  const [tripToDelete, setTripToDelete] = useState<TripItem | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);
  const [editingTripId, setEditingTripId] = useState<string | null>(null);
  const [editingTripRequestCount, setEditingTripRequestCount] = useState(0);
  const [activeTripsPage, setActiveTripsPage] = useState(1);
  const [pastTripsPage, setPastTripsPage] = useState(1);
  const [tripQuery, setTripQuery] = useState("");
  const [tripStatusFilter, setTripStatusFilter] = useState<TripStatusFilter>("active");
  const [tripPurposeFilter, setTripPurposeFilter] = useState("all");
  const [tripLimit, setTripLimit] = useState<number | null>(1);
  const effectiveQuery = embeddedInActivity && externalQuery !== undefined ? externalQuery : tripQuery;
  const effectiveStatusFilter = embeddedInActivity && externalStatusFilter !== undefined ? externalStatusFilter : tripStatusFilter;
  const effectivePurposeFilter = embeddedInActivity && externalPurposeFilter !== undefined ? externalPurposeFilter : tripPurposeFilter;
  const [tripForm, setTripForm] = useState<TripFormState>(EMPTY_TRIP_FORM);
  const [countriesAll, setCountriesAll] = useState<CountryEntry[]>(() => getCachedCountriesAll());
  const [citiesByCountryIso, setCitiesByCountryIso] = useState<Record<string, string[]>>({});

  const loadTrips = useCallback(async () => {
    setLoading(true);
    setError(null);

    const { data: authData } = await supabase.auth.getUser();
    if (!authData.user) {
      router.replace(embeddedInActivity ? "/auth?next=/activity?tab=trips" : "/auth");
      return;
    }

    setUserId(authData.user.id);
    setTripLimit(getPlanLimits(getBillingAccountState({ userMetadata: authData.user.user_metadata }).currentPlanId).tripsPerMonth);

    const buildQuery = (columns: string) =>
      supabase
        .from("trips")
        .select(columns)
        .eq("user_id", authData.user.id)
        .order("start_date", { ascending: true })
        .limit(200);

    const result = await buildQuery("id,destination_city,destination_country,start_date,end_date,purpose,status,created_at");

    if (result.error) {
      setError(result.error.message);
      setTrips([]);
      setActiveTripsPage(1);
      setPastTripsPage(1);
      setLoading(false);
      return;
    }

    const mapped = mapTripRows((result.data ?? []) as TripRow[]);

    // Fetch active request counts for all trips
    const tripIds = mapped.map((t) => t.id);
    if (tripIds.length > 0) {
      const countsRes = await supabase
        .from("trip_requests")
        .select("trip_id")
        .in("trip_id", tripIds)
        .in("status", ["pending", "accepted"]);

      if (!countsRes.error) {
        const countMap: Record<string, number> = {};
        for (const row of (countsRes.data ?? []) as { trip_id: string }[]) {
          countMap[row.trip_id] = (countMap[row.trip_id] ?? 0) + 1;
        }
        for (const trip of mapped) {
          trip.activeRequestCount = countMap[trip.id] ?? 0;
        }
      }
    }

    setTrips(mapped);
    setActiveTripsPage(1);
    setPastTripsPage(1);
    setLoading(false);
  }, [embeddedInActivity, router]);

  useEffect(() => {
    let cancelled = false;

    const run = async () => {
      if (cancelled) return;
      await loadTrips();
    };

    void run();

    return () => {
      cancelled = true;
    };
  }, [loadTrips]);

  const customTripPurposes = useMemo(
    () => trips.map((trip) => travelIntentReasonLabel(trip.purpose)).filter((value): value is string => Boolean(value && value !== "Trip")),
    [trips]
  );
  const tripPurposeOptions = useMemo(
    () => Array.from(new Set([...DEFAULT_TRIP_PURPOSES, ...customTripPurposes])),
    [customTripPurposes]
  );
  const filteredTrips = useMemo(() => {
    const queryText = effectiveQuery.trim().toLowerCase();
    return trips.filter((trip) => {
      const isActive = isTripLive(trip);
      if (effectiveStatusFilter === "active" && !isActive) return false;
      if (effectiveStatusFilter === "past" && isActive) return false;
      if (effectivePurposeFilter !== "all" && travelIntentReasonLabel(trip.purpose) !== effectivePurposeFilter) return false;
      if (!queryText) return true;
      return [
        trip.destinationCity,
        trip.destinationCountry,
        travelIntentReasonLabel(trip.purpose),
        trip.note,
      ].filter(Boolean).join(" ").toLowerCase().includes(queryText);
    });
  }, [effectivePurposeFilter, effectiveQuery, trips, effectiveStatusFilter]);
  const activeTrips = useMemo(() => filteredTrips.filter((trip) => isTripLive(trip)), [filteredTrips]);
  const pastTrips = useMemo(() => filteredTrips.filter((trip) => !isTripLive(trip)), [filteredTrips]);
  const tripsCreatedThisMonth = useMemo(() => trips.filter((trip) => isThisUtcMonth(trip.createdAt)).length, [trips]);
  const totalActiveTripsPages = useMemo(() => Math.max(1, Math.ceil(activeTrips.length / TRIPS_PAGE_SIZE)), [activeTrips.length]);
  const totalPastTripsPages = useMemo(() => Math.max(1, Math.ceil(pastTrips.length / TRIPS_PAGE_SIZE)), [pastTrips.length]);
  const currentActiveTripsPage = Math.min(activeTripsPage, totalActiveTripsPages);
  const currentPastTripsPage = Math.min(pastTripsPage, totalPastTripsPages);
  const paginatedActiveTrips = useMemo(
    () => activeTrips.slice((currentActiveTripsPage - 1) * TRIPS_PAGE_SIZE, currentActiveTripsPage * TRIPS_PAGE_SIZE),
    [activeTrips, currentActiveTripsPage]
  );
  const paginatedPastTrips = useMemo(
    () => pastTrips.slice((currentPastTripsPage - 1) * TRIPS_PAGE_SIZE, currentPastTripsPage * TRIPS_PAGE_SIZE),
    [currentPastTripsPage, pastTrips]
  );
  const canCreate = tripLimit === null || tripsCreatedThisMonth < tripLimit;
  useEffect(() => { onCanCreate?.(canCreate); }, [canCreate, onCanCreate]);
  useEffect(() => {
    onLimitInfo?.({ current: tripsCreatedThisMonth, limit: tripLimit, isMonthly: true });
  }, [tripsCreatedThisMonth, tripLimit, onLimitInfo]);
  useEffect(() => {
    onPurposeOptions?.(tripPurposeOptions);
  }, [tripPurposeOptions, onPurposeOptions]);
  const selectedCountryIso = useMemo(
    () => countriesAll.find((country) => country.name === tripForm.destinationCountry)?.isoCode ?? "",
    [countriesAll, tripForm.destinationCountry]
  );
  const availableCities = useMemo(() => {
    if (!selectedCountryIso) return [];
    return citiesByCountryIso[selectedCountryIso] ?? getCachedCitiesOfCountry(selectedCountryIso);
  }, [citiesByCountryIso, selectedCountryIso]);

  useEffect(() => {
    let cancelled = false;

    if (countriesAll.length > 0) {
      return () => {
        cancelled = true;
      };
    }

    void getCountriesAll()
      .then((countries) => {
        if (cancelled) return;
        setCountriesAll(countries);
      })
      .catch(() => {
        if (cancelled) return;
        setCountriesAll([]);
      });

    return () => {
      cancelled = true;
    };
  }, [countriesAll.length]);

  useEffect(() => {
    let cancelled = false;

    if (!selectedCountryIso) {
      return () => {
        cancelled = true;
      };
    }

    if (citiesByCountryIso[selectedCountryIso]?.length) {
      return () => {
        cancelled = true;
      };
    }

    const cachedCities = getCachedCitiesOfCountry(selectedCountryIso);
    if (cachedCities.length > 0) {
      return () => {
        cancelled = true;
      };
    }

    void getCitiesOfCountry(selectedCountryIso)
      .then((cities) => {
        if (cancelled) return;
        setCitiesByCountryIso((prev) => ({ ...prev, [selectedCountryIso]: cities }));
      })
      .catch((err) => {
        console.warn('[get-cities] Failed to fetch cities:', err instanceof Error ? err.message : err);
      });

    return () => {
      cancelled = true;
    };
  }, [citiesByCountryIso, selectedCountryIso]);

  useEffect(() => {
    if (!embeddedInActivity || searchParams.get("create") !== "trip" || createOpen) return;
    const frame = window.setTimeout(() => {
      setEditingTripId(null);
      setTripForm(EMPTY_TRIP_FORM);
      setCreateError(null);
      setCreateOpen(true);
      router.replace("/activity?tab=trips", { scroll: false });
    }, 0);
    return () => window.clearTimeout(frame);
  }, [createOpen, embeddedInActivity, router, searchParams]);

  function openCreateModal(prefill?: Partial<TripFormState>) {
    setEditingTripId(null);
    setTripForm({
      destinationCity: prefill?.destinationCity ?? "",
      destinationCountry: prefill?.destinationCountry ?? "",
      startDate: prefill?.startDate ?? "",
      endDate: prefill?.endDate ?? "",
      purpose: prefill?.purpose ?? "Festival / Event",
      note: prefill?.note ?? "",
    });
    setCreateError(null);
    setCreateOpen(true);
  }

  function openEditModal(trip: TripItem) {
    setEditingTripId(trip.id);
    setEditingTripRequestCount(trip.activeRequestCount);
    setTripForm({
      destinationCity: trip.destinationCity,
      destinationCountry: trip.destinationCountry,
      startDate: trip.startDate,
      endDate: trip.endDate,
      purpose: trip.purpose,
      note: trip.note,
    });
    setCreateError(null);
    setCreateOpen(true);
  }

  async function updateTrip() {
    const cleaned = trimForm(tripForm);
    if (!userId || !editingTripId) return;
    if (!cleaned.destinationCity || !cleaned.destinationCountry) {
      setCreateError("Destination city and country are required.");
      return;
    }
    if (!cleaned.startDate || !cleaned.endDate) {
      setCreateError("Arrival and departure dates are required.");
      return;
    }
    if (cleaned.endDate < cleaned.startDate) {
      setCreateError("Departure date must be after arrival date.");
      return;
    }

    setCreateBusy(true);
    setCreateError(null);

    const baseUpdate = {
      destination_city: cleaned.destinationCity,
      destination_country: cleaned.destinationCountry,
      start_date: cleaned.startDate,
      end_date: cleaned.endDate,
      purpose: cleaned.purpose,
    };

    const updateRes = await supabase
      .from("trips")
      .update(baseUpdate)
      .eq("id", editingTripId)
      .eq("user_id", userId);

    if (updateRes.error) {
      setCreateError(tripSaveErrorText(updateRes.error, cleaned.destinationCity));
      setCreateBusy(false);
      return;
    }

    setCreateBusy(false);
    setCreateOpen(false);
    setEditingTripId(null);
    setEditingTripRequestCount(0);
    setTripForm(EMPTY_TRIP_FORM);
    await loadTrips();
  }

  async function createTrip() {
    const cleaned = trimForm(tripForm);
    if (!userId) {
      setCreateError("You need to be signed in to create a trip.");
      return;
    }
    if (!canCreate) {
      setCreateError(`You can only have ${tripLimit ?? "unlimited"} active trip${(tripLimit ?? 0) === 1 ? "" : "s"} at a time. Delete or archive one first.`);
      return;
    }
    if (!cleaned.destinationCity || !cleaned.destinationCountry) {
      setCreateError("Destination city and country are required.");
      return;
    }
    if (!cleaned.startDate || !cleaned.endDate) {
      setCreateError("Arrival and departure dates are required.");
      return;
    }
    if (cleaned.endDate < cleaned.startDate) {
      setCreateError("Departure date must be after arrival date.");
      return;
    }

    setCreateBusy(true);
    setCreateError(null);

    const payload = {
      user_id: userId,
      destination_city: cleaned.destinationCity,
      destination_country: cleaned.destinationCountry,
      start_date: cleaned.startDate,
      end_date: cleaned.endDate,
      purpose: cleaned.purpose,
      status: "active",
    };

    const insertRes = await supabase.from("trips").insert(payload).select("id").maybeSingle();

    if (insertRes.error) {
      setCreateError(tripSaveErrorText(insertRes.error, cleaned.destinationCity));
      setCreateBusy(false);
      return;
    }

    setCreateBusy(false);
    setCreateOpen(false);
    setTripForm(EMPTY_TRIP_FORM);
    await loadTrips();
  }

  async function deleteTrip(trip: TripItem) {
    if (!userId) return;
    setDeleteBusyId(trip.id);
    setError(null);

    const result = await supabase.from("trips").delete().eq("id", trip.id).eq("user_id", userId);
    if (result.error) {
      setError(result.error.message);
      setDeleteBusyId(null);
      return;
    }

    setDeleteBusyId(null);
    await loadTrips();
  }

  const TripCard = ({ trip, archived = false }: { trip: TripItem; archived?: boolean }) => {
    const heroUrl = getTripHeroStorageUrl(trip.destinationCountry);
    const heroStorageFallback = getTripHeroStorageFolderUrl(trip.destinationCountry);
    const heroFallback = getTripHeroFallbackUrl(trip.destinationCity, trip.destinationCountry);
    const deleteBusy = deleteBusyId === trip.id;

    return (
      <article
        className={[
          "group/card overflow-hidden rounded-[24px] border border-white/[0.07] bg-[#0c0d13] transition-all duration-300",
          archived ? "opacity-75" : "hover:-translate-y-1 hover:border-white/[0.14] hover:shadow-[0_20px_60px_rgba(0,0,0,0.6)]",
        ].join(" ")}
      >
        {/* Hero */}
        <div className="relative h-[200px] overflow-hidden">
          <div className="absolute inset-0" style={{ backgroundImage: FALLBACK_GRADIENT }} />
          {(heroUrl || heroStorageFallback || heroFallback) ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={heroUrl || heroStorageFallback || heroFallback}
              alt={`${trip.destinationCity || "Trip"} hero`}
              className="absolute inset-0 h-full w-full object-cover transition-transform duration-700 group-hover/card:scale-105"
              loading="lazy"
              referrerPolicy="no-referrer"
              crossOrigin="anonymous"
              data-fallback-storage={heroStorageFallback || ""}
              data-fallback={heroFallback || ""}
              onError={(event) => {
                const target = event.currentTarget;
                const fallbackStorage = target.dataset.fallbackStorage;
                const fallback = target.dataset.fallback;
                if (fallbackStorage && target.src !== fallbackStorage) { target.src = fallbackStorage; return; }
                if (fallback && target.src !== fallback) { target.src = fallback; }
              }}
            />
          ) : null}
          {/* Stronger gradient for legibility */}
          <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(0,0,0,0.1)_0%,rgba(0,0,0,0.45)_50%,rgba(0,0,0,0.88)_100%)]" />
          {/* Top gradient bar */}
          <div className="absolute inset-x-0 top-0 h-[3px] bg-[linear-gradient(90deg,#00F5FF,#FF00FF)]" />
          {/* Purpose badge */}
          <div className="absolute left-4 top-4">
            <span className="rounded-full border border-[#00F5FF]/30 bg-black/50 px-3 py-1 text-[10px] font-black uppercase tracking-widest text-[#00F5FF] backdrop-blur-sm">
              {trip.purpose || "Trip"}
            </span>
          </div>
          {/* City + country + dates */}
          <div className="absolute inset-x-4 bottom-4">
            <p className="text-[30px] font-black leading-none tracking-tight text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.8)]">
              {trip.destinationCity || "Destination"}
            </p>
            {trip.destinationCountry ? (
              <p className="mt-1 text-[11px] font-bold uppercase tracking-[0.2em] text-white/60">
                {trip.destinationCountry}
              </p>
            ) : null}
            <div className="mt-2.5 inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/60 px-3 py-1.5 backdrop-blur-sm">
              <span className="material-symbols-outlined text-[13px] text-[#00F5FF]">calendar_month</span>
              <span className="text-[11px] font-bold tracking-wide text-white/90">
                {formatDateCompact(trip.startDate)} – {formatDateCompact(trip.endDate)}
              </span>
            </div>
          </div>
        </div>

        {/* Body */}
        <div className="flex flex-col gap-3 p-4">
          {trip.note ? (
            <p className="line-clamp-2 text-[13px] leading-relaxed text-white/55">{trip.note}</p>
          ) : null}

          <div className={archived ? "grid grid-cols-2 gap-2" : "grid grid-cols-3 gap-2"}>
            {!archived ? (
              <button
                type="button"
                onClick={() => openEditModal(trip)}
                className="min-h-[40px] rounded-xl text-[11px] font-black uppercase tracking-[0.1em] text-[#071116] transition hover:opacity-90"
                style={{ backgroundImage: "linear-gradient(90deg,#00F5FF,#FF00FF)" }}
              >
                Edit
              </button>
            ) : null}
            <button
              type="button"
              // Same place and purpose, new dates: the same place on the same dates is refused as a duplicate.
              onClick={() => openCreateModal({
                destinationCity: trip.destinationCity,
                destinationCountry: trip.destinationCountry,
                purpose: trip.purpose,
                note: trip.note,
              })}
              className="min-h-[40px] rounded-xl border border-white/10 bg-white/[0.05] text-[11px] font-black uppercase tracking-[0.1em] text-white/70 transition hover:bg-white/[0.09] hover:text-white"
            >
              Duplicate
            </button>
            <button
              type="button"
              onClick={() => setTripToDelete(trip)}
              disabled={deleteBusy}
              className="min-h-[40px] rounded-xl border border-red-500/25 bg-red-500/[0.07] text-[11px] font-black uppercase tracking-[0.1em] text-red-400 transition hover:bg-red-500/15 hover:text-red-300 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {deleteBusy ? "Deleting…" : "Delete"}
            </button>
          </div>
        </div>
      </article>
    );
  };

  return (
    <div className={embeddedInActivity ? "font-sans text-white" : "min-h-screen bg-[#0A0A0A] font-sans text-white"}>
      {embeddedInActivity ? null : <Nav />}

      <main className={embeddedInActivity ? "w-full" : "mx-auto w-full max-w-[1180px] px-4 pb-28 pt-7 sm:pb-16 sm:px-6 lg:px-8"}>
        {error ? (
          <div className="mb-4 rounded-xl border border-rose-400/35 bg-rose-500/10 px-4 py-3 text-sm text-rose-100">{error}</div>
        ) : null}

        {loading ? (
          <div className="space-y-8">
            {/* Active Trips skeleton */}
            <div>
              <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-3">
                  <div className="h-6 w-28 animate-pulse rounded bg-white/10" />
                  <div className="h-5 w-12 animate-pulse rounded-full border border-white/10 bg-white/[0.04]" />
                </div>
                <div className="h-10 w-full animate-pulse rounded-full bg-[#00F5FF]/80 sm:w-32" />
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {Array.from({ length: 3 }).map((_, index) => (
                  <div key={`trip-sk-active-${index}`} className="overflow-hidden rounded-[28px] border border-white/10 bg-white/[0.04]">
                    <div className="h-40 animate-pulse bg-white/5" />
                    <div className="space-y-3 p-5">
                      <div className="h-5 w-3/4 animate-pulse rounded bg-white/10" />
                      <div className="h-4 w-1/2 animate-pulse rounded bg-white/10" />
                      <div className="h-4 w-2/3 animate-pulse rounded bg-white/10" />
                    </div>
                  </div>
                ))}
              </div>
            </div>
            {/* Past Trips skeleton */}
            <div>
              <div className="mb-4 flex items-center justify-between gap-3">
                <div className="h-6 w-24 animate-pulse rounded bg-white/10" />
                <div className="h-4 w-20 animate-pulse rounded bg-white/10" />
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {Array.from({ length: 2 }).map((_, index) => (
                  <div key={`trip-sk-past-${index}`} className="overflow-hidden rounded-[28px] border border-white/10 bg-white/[0.04]">
                    <div className="h-40 animate-pulse bg-white/5" />
                    <div className="space-y-3 p-5">
                      <div className="h-5 w-3/4 animate-pulse rounded bg-white/10" />
                      <div className="h-4 w-1/2 animate-pulse rounded bg-white/10" />
                      <div className="h-4 w-2/3 animate-pulse rounded bg-white/10" />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <section className="animate-fade-in space-y-8">
            {!embeddedInActivity && (
              <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-end">
                <ActivityLimitPill
                  label="Trips"
                  current={activeTrips.length}
                  limit={tripLimit}
                  compact
                  upgradeHint={paidUpgradeHint("Upgrade to Plus to have more active trips.")}
                />
                <label className="group relative w-full lg:max-w-[300px]">
                  <span className="material-symbols-outlined pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[16px] text-white/35 transition-colors group-focus-within:text-cyan-300">
                    search
                  </span>
                  <input
                    type="text"
                    value={tripQuery}
                    onChange={(event) => setTripQuery(event.target.value)}
                    placeholder="Search trips..."
                    className="h-10 w-full rounded-full border border-white/10 bg-white/[0.05] pl-9 pr-3 text-[13px] text-white/90 outline-none placeholder:text-white/35 transition focus:border-[#00F5FF]/50 focus:ring-1 focus:ring-[#00F5FF]/25"
                  />
                </label>
                <div className="relative w-full lg:w-[170px]">
                  <select
                    value={tripStatusFilter}
                    onChange={(event) => setTripStatusFilter((event.target.value as TripStatusFilter) || "active")}
                    className="h-10 w-full appearance-none rounded-full border border-white/10 bg-white/[0.05] px-4 pr-9 text-[13px] font-semibold text-white/90 outline-none focus:border-[#00F5FF]/50 focus:ring-1 focus:ring-[#00F5FF]/25"
                  >
                    <option value="active">Active</option>
                    <option value="past">Past</option>
                    <option value="all">All</option>
                  </select>
                  <span className="material-symbols-outlined pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[18px] text-white/35">
                    expand_more
                  </span>
                </div>
                <div className="relative w-full lg:w-[220px]">
                  <select
                    value={tripPurposeFilter}
                    onChange={(event) => setTripPurposeFilter(event.target.value || "all")}
                    className="h-10 w-full appearance-none rounded-full border border-white/10 bg-white/[0.05] px-4 pr-9 text-[13px] font-semibold text-white/90 outline-none focus:border-[#00F5FF]/50 focus:ring-1 focus:ring-[#00F5FF]/25"
                  >
                    <option value="all">All reasons</option>
                    {tripPurposeOptions.map((purpose) => (
                      <option key={`trip-purpose-${purpose}`} value={purpose}>
                        {purpose}
                      </option>
                    ))}
                  </select>
                  <span className="material-symbols-outlined pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[18px] text-white/35">
                    expand_more
                  </span>
                </div>
              </div>
            )}
            {effectiveStatusFilter !== "past" ? <div>
              <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-3">
                  <h2 className="text-lg font-bold text-white">Active Trips</h2>
                  <div className="rounded-full border border-white/10 bg-white/[0.04] px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-white/65">
                    {activeTrips.length} live
                  </div>
                </div>
                {!embeddedInActivity ? <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end">
                  <button
                    type="button"
                    onClick={() => openCreateModal()}
                    disabled={!canCreate}
                    className="inline-flex min-h-[38px] items-center justify-center rounded-full px-4 text-xs font-black uppercase tracking-[0.12em] text-[#0A0A0A] transition disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-white/35"
                    style={canCreate ? { backgroundImage: "linear-gradient(90deg,#00F5FF 0%, #FF00FF 100%)" } : undefined}
                    title={canCreate ? "Create trip" : `You've used your ${tripLimit} trips for this month.`}
                  >
                    Create trip
                  </button>
                </div> : null}
              </div>
              {tripLimit !== null && activeTrips.length > tripLimit && (
                <div className="mb-4 rounded-2xl border border-amber-400/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
                  You currently have <strong>{activeTrips.length}</strong> active trips but the limit is <strong>{tripLimit}</strong>. Please delete or archive the extra trips — new trips cannot be created until you are within the limit.
                </div>
              )}
              {activeTrips.length === 0 ? (
                <div className="rounded-[28px] border border-dashed border-white/12 bg-[linear-gradient(180deg,rgba(255,255,255,0.05),rgba(255,255,255,0.02))] p-7">
                  <p className="text-base font-semibold text-white">No active trips yet.</p>
                  <p className="mt-2 max-w-xl text-sm leading-6 text-white/60">
                    Going somewhere to dance? Add your trip so dancers and hosts there can find you.
                  </p>
                  {/* The only other way in was a small + at the top, easy to miss on a phone. */}
                  <button
                    type="button"
                    onClick={() => openCreateModal()}
                    disabled={!canCreate}
                    className="mt-5 inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-full px-6 text-sm font-black text-[#0A0A0A] transition active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-white/35 sm:w-auto"
                    style={canCreate ? { backgroundImage: "linear-gradient(90deg,#00F5FF 0%, #FF00FF 100%)" } : undefined}
                  >
                    <span className="material-symbols-outlined text-[18px]">flight_takeoff</span>
                    Add a trip
                  </button>
                  {!canCreate && tripLimit !== null ? (
                    <p className="mt-2 text-xs text-white/45">You&apos;ve used your {tripLimit} trips for this month.</p>
                  ) : null}
                </div>
              ) : (
                <div className="animate-fade-in-grid grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {paginatedActiveTrips.map((trip) => (
                    <TripCard key={trip.id} trip={trip} />
                  ))}
                </div>
              )}
              {activeTrips.length ? (
                <PaginationControls
                  page={currentActiveTripsPage}
                  totalPages={totalActiveTripsPages}
                  totalItems={activeTrips.length}
                  pageSize={TRIPS_PAGE_SIZE}
                  itemLabel="trips"
                  onPageChange={(page) => setActiveTripsPage(Math.max(1, Math.min(page, totalActiveTripsPages)))}
                  className="pt-1"
                />
              ) : null}
            </div> : null}

            {effectiveStatusFilter !== "active" ? <div>
              <div className="mb-4 flex items-center justify-between gap-3">
                <h2 className="text-lg font-bold text-white">Past Trips</h2>
                <p className="text-xs uppercase tracking-[0.14em] text-white/45">{pastTrips.length} archived</p>
              </div>
              {pastTrips.length === 0 ? (
                <div className="rounded-[28px] border border-dashed border-white/12 bg-[linear-gradient(180deg,rgba(255,255,255,0.04),rgba(255,255,255,0.02))] p-6 text-sm text-white/60">
                  No archived trips yet.
                </div>
              ) : (
                <div className="animate-fade-in-grid grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {paginatedPastTrips.map((trip) => (
                    <TripCard key={trip.id} trip={trip} archived />
                  ))}
                </div>
              )}
              {pastTrips.length ? (
                <PaginationControls
                  page={currentPastTripsPage}
                  totalPages={totalPastTripsPages}
                  totalItems={pastTrips.length}
                  pageSize={TRIPS_PAGE_SIZE}
                  itemLabel="archived trips"
                  onPageChange={(page) => setPastTripsPage(Math.max(1, Math.min(page, totalPastTripsPages)))}
                  className="pt-1"
                />
              ) : null}
            </div> : null}
          </section>
        )}
      </main>

      {createOpen ? (
        <div className="fixed inset-0 z-[90] flex items-end justify-center bg-black/78 px-0 py-0 backdrop-blur-md sm:items-center sm:px-4 sm:py-6">
          <div className="relative flex max-h-[92dvh] w-full max-w-[620px] flex-col overflow-hidden rounded-t-[28px] border border-[#00F5FF]/16 bg-[#0e1417] text-white shadow-[0_28px_100px_rgba(0,0,0,0.55)] sm:rounded-[30px]">
            {/* Drag handle for mobile bottom sheet */}
            <div className="flex justify-center pt-3 pb-0 sm:hidden">
              <div className="h-1 w-10 rounded-full bg-white/20" />
            </div>
            <button
              type="button"
              onClick={() => {
                setCreateOpen(false);
                setCreateError(null);
                setEditingTripId(null);
                setEditingTripRequestCount(0);
              }}
              className="absolute right-4 top-4 z-20 rounded-full border border-white/10 bg-white/[0.04] p-2 text-white/55 transition hover:border-white/20 hover:text-white"
              aria-label="Close trip modal"
            >
              <span className="material-symbols-outlined text-[20px]">close</span>
            </button>

            <div className="border-b border-white/10 bg-[linear-gradient(135deg,rgba(0,245,255,0.12),rgba(255,0,255,0.08)_55%,rgba(255,255,255,0.03))] px-5 pb-5 pt-5 sm:px-6">
              <div className="flex items-start justify-between gap-4 pr-10">
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#00F5FF]">Trips</p>
                  <h2 className="mt-2 text-[28px] font-black tracking-tight text-white">{editingTripId ? "Edit trip" : "Create trip"}</h2>
                  {!editingTripId ? (
                    <p className="mt-2 max-w-md text-sm leading-6 text-white/68">
                      Say where you&apos;re going. Dancers and hosts there can find you and say hi.
                    </p>
                  ) : null}
                </div>
                {!editingTripId ? (
                  <div className="hidden rounded-2xl border border-white/10 bg-black/25 px-4 py-3 text-right sm:block">
                    <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-white/45">Active trips</div>
                    <div className="mt-1 text-2xl font-black text-white">{activeTrips.length}/{tripLimit ?? "Unlimited"}</div>
                  </div>
                ) : null}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">

              {editingTripId && editingTripRequestCount > 0 ? (
                <div className="mb-5 overflow-hidden rounded-2xl border border-[#00F5FF]/25 bg-[#00F5FF]/[0.05]">
                  <div className="flex items-start gap-3 px-4 py-4">
                    <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#00F5FF]/30 bg-[#00F5FF]/10">
                      <span className="material-symbols-outlined text-[18px] text-[#00F5FF]">lock</span>
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold text-[#b8fbff]">
                        Trip locked — {editingTripRequestCount === 1 ? "1 active request" : `${editingTripRequestCount} active requests`}
                      </p>
                      <p className="mt-1 text-xs leading-5 text-[#b8fbff]/60">
                        This trip cannot be edited while there are pending or accepted requests. Resolve all requests first, then you can make changes.
                      </p>
                    </div>
                  </div>
                </div>
              ) : null}

              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-2 block text-[12px] font-semibold uppercase tracking-[0.16em] text-white/55">Destination country *</span>
                  <div className="sm:hidden">
                    <SearchableMobileSelect
                      label="Destination country"
                      value={tripForm.destinationCountry}
                      options={countriesAll.map((country) => country.name)}
                      placeholder="Select country"
                      searchPlaceholder="Search countries..."
                      disabled={editingTripRequestCount > 0}
                      onSelect={(nextCountry) =>
                        setTripForm((prev) => ({
                          ...prev,
                          destinationCountry: nextCountry,
                          destinationCity: "",
                        }))
                      }
                      buttonClassName="w-full rounded-2xl border border-white/10 bg-[#0b1012] px-4 py-3 text-left text-sm text-white disabled:cursor-not-allowed disabled:opacity-40"
                    />
                  </div>
                  <div className="relative">
                    <select
                      value={tripForm.destinationCountry}
                      onChange={(event) =>
                        setTripForm((prev) => ({
                          ...prev,
                          destinationCountry: event.target.value,
                          destinationCity: "",
                        }))
                      }
                      disabled={editingTripRequestCount > 0}
                      className="hidden w-full appearance-none rounded-2xl border border-white/10 bg-[#0b1012] px-4 py-3 text-sm text-white outline-none transition focus:border-[#00F5FF]/45 focus:ring-2 focus:ring-[#00F5FF]/12 disabled:cursor-not-allowed disabled:opacity-40 sm:block"
                    >
                      <option value="">Select country</option>
                      {countriesAll.map((country) => (
                        <option key={country.isoCode} value={country.name}>
                          {country.name}
                        </option>
                      ))}
                    </select>
                    <span className="material-symbols-outlined pointer-events-none absolute right-3 top-1/2 hidden -translate-y-1/2 text-[18px] text-white/35 sm:block">
                      expand_more
                    </span>
                  </div>
                </label>

                <label className="block">
                  <span className="mb-2 block text-[12px] font-semibold uppercase tracking-[0.16em] text-white/55">Destination city *</span>
                  <div className="sm:hidden">
                    <SearchableMobileSelect
                      label="Destination city"
                      value={tripForm.destinationCity}
                      options={availableCities}
                      placeholder={tripForm.destinationCountry ? "Select city" : "Select country first"}
                      searchPlaceholder="Search cities..."
                      disabled={!tripForm.destinationCountry || editingTripRequestCount > 0}
                      emptyMessage={!tripForm.destinationCountry ? "Choose a country first." : "No cities found."}
                      onSelect={(nextCity) => setTripForm((prev) => ({ ...prev, destinationCity: nextCity }))}
                      buttonClassName="w-full rounded-2xl border border-white/10 bg-[#0b1012] px-4 py-3 text-left text-sm text-white disabled:cursor-not-allowed disabled:opacity-40"
                    />
                  </div>
                  <div className="relative">
                    <select
                      value={tripForm.destinationCity}
                      onChange={(event) => setTripForm((prev) => ({ ...prev, destinationCity: event.target.value }))}
                      disabled={!tripForm.destinationCountry || editingTripRequestCount > 0}
                      className="hidden w-full appearance-none rounded-2xl border border-white/10 bg-[#0b1012] px-4 py-3 text-sm text-white outline-none transition focus:border-[#00F5FF]/45 focus:ring-2 focus:ring-[#00F5FF]/12 disabled:cursor-not-allowed disabled:opacity-40 sm:block"
                    >
                      <option value="">{tripForm.destinationCountry ? "Select city" : "Select country first"}</option>
                      {availableCities.map((city) => (
                        <option key={city} value={city}>
                          {city}
                        </option>
                      ))}
                    </select>
                    <span className="material-symbols-outlined pointer-events-none absolute right-3 top-1/2 hidden -translate-y-1/2 text-[18px] text-white/35 sm:block">
                      expand_more
                    </span>
                  </div>
                </label>

                <label className="block">
                  <span className="mb-2 block text-[12px] font-semibold uppercase tracking-[0.16em] text-white/55">Arrival date *</span>
                  <input
                    type="date"
                    value={tripForm.startDate}
                    min={new Date().toLocaleDateString("en-CA")}
                    onChange={(event) =>
                      setTripForm((prev) => ({
                        ...prev,
                        startDate: event.target.value,
                        // Picking an arrival after the departure clears the departure instead of failing on Create.
                        endDate: prev.endDate && event.target.value && prev.endDate < event.target.value ? "" : prev.endDate,
                      }))
                    }
                    disabled={editingTripRequestCount > 0}
                    className="dark-calendar-input w-full rounded-2xl border border-white/10 bg-[#0b1012] px-4 py-3 text-sm text-white outline-none transition focus:border-[#00F5FF]/45 focus:ring-2 focus:ring-[#00F5FF]/12 disabled:cursor-not-allowed disabled:opacity-40"
                  />
                </label>

                <label className="block">
                  <span className="mb-2 block text-[12px] font-semibold uppercase tracking-[0.16em] text-white/55">Departure date *</span>
                  <input
                    type="date"
                    value={tripForm.endDate}
                    min={tripForm.startDate || new Date().toLocaleDateString("en-CA")}
                    onChange={(event) => setTripForm((prev) => ({ ...prev, endDate: event.target.value }))}
                    disabled={editingTripRequestCount > 0}
                    className="dark-calendar-input w-full rounded-2xl border border-white/10 bg-[#0b1012] px-4 py-3 text-sm text-white outline-none transition focus:border-[#00F5FF]/45 focus:ring-2 focus:ring-[#00F5FF]/12 disabled:cursor-not-allowed disabled:opacity-40"
                  />
                </label>
              </div>

              <div className="mt-4">
                <label className="block">
                  <span className="mb-2 block text-[12px] font-semibold uppercase tracking-[0.16em] text-white/55">Purpose *</span>
                  <select
                    value={tripForm.purpose}
                    onChange={(event) => setTripForm((prev) => ({ ...prev, purpose: event.target.value }))}
                    disabled={editingTripRequestCount > 0}
                    className="w-full rounded-2xl border border-white/10 bg-[#0b1012] px-4 py-3 text-sm text-white outline-none transition focus:border-[#00F5FF]/45 focus:ring-2 focus:ring-[#00F5FF]/12 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {tripPurposeOptions.map((purpose) => (
                      <option key={purpose} value={purpose}>
                        {purpose}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="mt-4">
                <label className="block">
                  <span className="mb-2 block text-[12px] font-semibold uppercase tracking-[0.16em] text-white/55">Description</span>
                  <textarea
                    value={tripForm.note}
                    onChange={(event) => setTripForm((prev) => ({ ...prev, note: event.target.value }))}
                    rows={4}
                    maxLength={600}
                    placeholder="Add what this trip is for and what kind of coordination is useful."
                    autoComplete="off"
                    autoCapitalize="sentences"
                    disabled={editingTripRequestCount > 0}
                    className="w-full rounded-2xl border border-white/10 bg-[#0b1012] px-4 py-3 text-sm text-white outline-none transition placeholder:text-white/30 focus:border-[#00F5FF]/45 focus:ring-2 focus:ring-[#00F5FF]/12 disabled:cursor-not-allowed disabled:opacity-40"
                  />
                  <div className="mt-2 text-right text-[11px] text-white/40">{tripForm.note.length}/600</div>
                </label>
              </div>
            </div>

            <div className="flex flex-col gap-3 border-t border-white/10 bg-black/18 px-4 py-4 sm:flex-row sm:items-center sm:justify-end sm:px-6">
              {/* Next to the button, so it's seen on a phone (the top of the sheet is usually scrolled away). */}
              {createError ? (
                <div role="alert" className="rounded-2xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-100 sm:mr-auto">
                  {createError}
                </div>
              ) : null}
              {/* The X closes the sheet; a second "Cancel" only when there's nothing else to press (locked trip). */}
              {editingTripId && editingTripRequestCount > 0 ? (
              <button
                type="button"
                onClick={() => {
                  setCreateOpen(false);
                  setCreateError(null);
                  setEditingTripId(null);
                  setEditingTripRequestCount(0);
                }}
                className="min-h-[44px] rounded-2xl border border-white/12 bg-white/[0.04] px-5 text-sm font-semibold text-white/75 transition hover:border-white/20 hover:bg-white/[0.08] hover:text-white"
              >
                Close
              </button>
              ) : null}
              {editingTripId && editingTripRequestCount > 0 ? null : (
                <button
                  type="button"
                  onClick={editingTripId ? updateTrip : createTrip}
                  disabled={createBusy || (!editingTripId && !canCreate)}
                  className="min-h-[44px] rounded-2xl px-6 text-sm font-black uppercase tracking-[0.12em] text-[#0A0A0A] transition disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-white/35"
                  style={createBusy || (!editingTripId && !canCreate) ? undefined : { backgroundImage: "linear-gradient(90deg,#00F5FF 0%, #FF00FF 100%)" }}
                >
                  {createBusy ? (editingTripId ? "Saving..." : "Creating...") : (editingTripId ? "Save changes" : "Create")}
                </button>
              )}
            </div>
          </div>
        </div>
      ) : null}
      <ConfirmationDialog
        open={Boolean(tripToDelete)}
        title="Delete trip?"
        description={`Delete trip to ${tripToDelete?.destinationCity || tripToDelete?.destinationCountry || "this destination"}? This cannot be undone.`}
        confirmLabel="Delete"
        confirmVariant="danger"
        busy={Boolean(tripToDelete && deleteBusyId === tripToDelete.id)}
        onCancel={() => setTripToDelete(null)}
        onConfirm={() => { const t = tripToDelete; setTripToDelete(null); if (t) void deleteTrip(t); }}
      />
    </div>
  );
}
