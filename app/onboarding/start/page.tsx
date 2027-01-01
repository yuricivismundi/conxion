"use client";

// One-screen onboarding: name, where you dance, what you dance, 18+.
// Everything else (username, role, level, photo, languages, availability) is
// automatic or asked later, when the member actually needs it.

import Image from "next/image";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import SearchableMobileSelect from "@/components/SearchableMobileSelect";
import {
  getCachedCitiesOfCountry,
  getCachedCountriesAll,
  getCitiesOfCountry,
  getCountriesAll,
  type CountryEntry,
} from "@/lib/country-city-client";
import { readOnboardingDraft, clearOnboardingDraft, writeOnboardingDraft } from "@/lib/onboardingDraft";
import { requestUsernameCheck } from "@/lib/username/client";
import { buildUsernameSuggestionBase, normalizeUsername, USERNAME_MAX_LENGTH } from "@/lib/username/normalize";
import { mapUsernameServerError, validateUsernameFormat } from "@/lib/username/validate";
import { supabase } from "@/lib/supabase/client";
import { takeReturnPath } from "@/lib/auth/return-path";
import { toUserMessage } from "@/lib/errors/user-message";

const STYLES = ["Bachata", "Salsa", "Kizomba", "Zouk", "Tango"] as const;
const CORE_STYLE_KEYS = new Set(["bachata", "salsa", "kizomba", "zouk", "tango"]);
const LEVELS = [
  { label: "Just started", value: "Beginner (0–3 months)" },
  { label: "Under 1 year", value: "Improver (3–9 months)" },
  { label: "1–2 years", value: "Intermediate (9–24 months)" },
  { label: "2+ years", value: "Advanced (2+ years)" },
] as const;
const TEACHER_LEVEL = "Teacher/Competitor (3+ years)";

// Best-guess location from the device time zone, so most people don't touch the dropdowns.
const TZ_LOCATION: Record<string, { country: string; city: string }> = {
  "Europe/Tallinn": { country: "Estonia", city: "Tallinn" },
  "Europe/Riga": { country: "Latvia", city: "Riga" },
  "Europe/Vilnius": { country: "Lithuania", city: "Vilnius" },
  "Europe/Helsinki": { country: "Finland", city: "Helsinki" },
  "Europe/Stockholm": { country: "Sweden", city: "Stockholm" },
  "Europe/Oslo": { country: "Norway", city: "Oslo" },
  "Europe/Copenhagen": { country: "Denmark", city: "Copenhagen" },
  "Europe/Warsaw": { country: "Poland", city: "Warsaw" },
  "Europe/Berlin": { country: "Germany", city: "Berlin" },
  "Europe/Amsterdam": { country: "Netherlands", city: "Amsterdam" },
  "Europe/Brussels": { country: "Belgium", city: "Brussels" },
  "Europe/Paris": { country: "France", city: "Paris" },
  "Europe/Madrid": { country: "Spain", city: "Madrid" },
  "Europe/Lisbon": { country: "Portugal", city: "Lisbon" },
  "Europe/Rome": { country: "Italy", city: "Rome" },
  "Europe/Vienna": { country: "Austria", city: "Vienna" },
  "Europe/Zurich": { country: "Switzerland", city: "Zürich" },
  "Europe/Prague": { country: "Czech Republic", city: "Prague" },
  "Europe/Budapest": { country: "Hungary", city: "Budapest" },
  "Europe/Athens": { country: "Greece", city: "Athens" },
  "Europe/Dublin": { country: "Ireland", city: "Dublin" },
  "Europe/London": { country: "United Kingdom", city: "London" },
  "Europe/Kyiv": { country: "Ukraine", city: "Kyiv" },
  "Europe/Kiev": { country: "Ukraine", city: "Kyiv" },
  "America/Mexico_City": { country: "Mexico", city: "Ciudad de México" },
  "America/Bogota": { country: "Colombia", city: "Bogotá D.C." },
  "America/Santo_Domingo": { country: "Dominican Republic", city: "Santo Domingo" },
};
const DEFAULT_LEVEL = "Improver (3–9 months)";
const EXTRA_ROLES = [
  { label: "I teach", value: "Teacher" },
  { label: "I organize events", value: "Organizer" },
  { label: "I DJ", value: "DJ" },
] as const;
const FIELD =
  "w-full rounded-xl border border-white/10 bg-[#121212] px-4 py-3 text-left text-sm text-[#E0E0E0] outline-none focus:border-[#00F5FF]/60 focus:ring-1 focus:ring-[#00F5FF]/30 disabled:opacity-50";

function chipClass(active: boolean) {
  return [
    "rounded-full border px-4 py-2 text-sm font-semibold transition-colors",
    active ? "border-[#00F5FF] bg-[#00F5FF]/15 text-white" : "border-white/15 bg-white/[0.03] text-white/70 hover:border-white/30",
  ].join(" ");
}

async function pickAvailableUsername(displayName: string, userId: string): Promise<string> {
  const base = normalizeUsername(buildUsernameSuggestionBase(displayName) || displayName).slice(0, USERNAME_MAX_LENGTH - 4);
  const candidates = [base, `${base}${Math.floor(10 + Math.random() * 90)}`, `${base}${Math.floor(1000 + Math.random() * 9000)}`];
  for (const candidate of candidates) {
    if (!validateUsernameFormat(candidate).valid) continue;
    const res = await requestUsernameCheck({ username: candidate, seed: base, currentUserId: userId });
    if (res.available) return res.normalizedUsername || candidate;
    if (res.suggestion && validateUsernameFormat(res.suggestion).valid) {
      const again = await requestUsernameCheck({ username: res.suggestion, seed: base, currentUserId: userId });
      if (again.available) return again.normalizedUsername || res.suggestion;
    }
  }
  return `dancer${Date.now().toString().slice(-8)}`;
}

export default function OnboardingStartPage() {
  const router = useRouter();
  const [userId, setUserId] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  const [displayName, setDisplayName] = useState("");
  const [countriesAll, setCountriesAll] = useState<CountryEntry[]>(() => getCachedCountriesAll());
  const [country, setCountry] = useState("");
  const [city, setCity] = useState("");
  const [cityNames, setCityNames] = useState<string[]>([]);
  const [loadingCities, setLoadingCities] = useState(false);
  const [styles, setStyles] = useState<string[]>([]);
  const [otherOn, setOtherOn] = useState(false);
  const [otherStyle, setOtherStyle] = useState("");
  const [level, setLevel] = useState<string>("");
  const [extraRoles, setExtraRoles] = useState<string[]>([]);
  const [adult, setAdult] = useState(false);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Session + existing profile check + prefill from an older draft / auth metadata.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data } = await supabase.auth.getUser();
      const user = data.user;
      if (!user) {
        router.replace("/auth");
        return;
      }
      const existing = await supabase.from("profiles").select("user_id").eq("user_id", user.id).maybeSingle();
      if (cancelled) return;
      if (existing.data) {
        router.replace(takeReturnPath() ?? "/events");
        return;
      }
      const draft = readOnboardingDraft();
      const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
      const metaName = [meta.full_name, meta.name].find((v) => typeof v === "string" && v.trim().length > 0) as string | undefined;
      /* eslint-disable react-hooks/set-state-in-effect -- one-time hydration after auth check. */
      setUserId(user.id);
      setDisplayName((draft.displayName ?? metaName ?? "").slice(0, 48));
      if (draft.country) setCountry(draft.country);
      if (draft.city) setCity(draft.city);
      if (Array.isArray(draft.styles)) setStyles(draft.styles.filter((s) => (STYLES as readonly string[]).includes(s)));
      if (!draft.country) {
        try {
          const guess = TZ_LOCATION[Intl.DateTimeFormat().resolvedOptions().timeZone];
          if (guess) {
            setCountry(guess.country);
            if (!draft.city) setCity(guess.city);
          }
        } catch {
          /* no guess */
        }
      }
      setAdult(draft.ageConfirmed === true || Boolean(meta.age_confirmed_at || meta.age_confirmed === true));
      setReady(true);
      /* eslint-enable react-hooks/set-state-in-effect */
    })();
    return () => {
      cancelled = true;
    };
  }, [router]);

  useEffect(() => {
    if (countriesAll.length > 0) return;
    let cancelled = false;
    void getCountriesAll().then((list) => {
      if (!cancelled) setCountriesAll(list);
    });
    return () => {
      cancelled = true;
    };
  }, [countriesAll.length]);

  const countryNames = useMemo(() => countriesAll.map((c) => c.name), [countriesAll]);
  const iso = useMemo(() => countriesAll.find((c) => c.name === country)?.isoCode ?? "", [countriesAll, country]);

  useEffect(() => {
    let cancelled = false;
    /* eslint-disable react-hooks/set-state-in-effect -- city list follows the chosen country. */
    if (!iso) {
      setCityNames([]);
      setLoadingCities(false);
      return;
    }
    const cached = getCachedCitiesOfCountry(iso);
    if (cached.length > 0) {
      setCityNames(cached);
      setLoadingCities(false);
      return;
    }
    setLoadingCities(true);
    /* eslint-enable react-hooks/set-state-in-effect */
    void getCitiesOfCountry(iso)
      .then((list) => {
        if (cancelled) return;
        setCityNames(list);
        setLoadingCities(false);
      })
      .catch(() => {
        if (cancelled) return;
        setCityNames([]);
        setLoadingCities(false);
      });
    return () => {
      cancelled = true;
    };
  }, [iso]);

  const allStyles = useMemo(() => {
    const list = [...styles];
    const other = otherStyle.trim();
    if (otherOn && other.length >= 2) list.push(other);
    return list;
  }, [styles, otherOn, otherStyle]);

  const canSubmit =
    displayName.trim().length >= 2 && country.trim().length >= 2 && city.trim().length >= 1 && allStyles.length > 0 && adult && !saving;

  function toggle(list: string[], value: string) {
    return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
  }

  async function submit() {
    if (!canSubmit || !userId) return;
    setSaving(true);
    setError(null);
    try {
      const name = displayName.trim();
      const confirmedAt = new Date().toISOString();
      writeOnboardingDraft({ ageConfirmed: true, ageConfirmedAt: confirmedAt, displayName: name, country, city, styles });
      await supabase.auth.updateUser({ data: { age_confirmed: true, age_confirmed_at: confirmedAt } }).catch(() => null);

      const username = await pickAvailableUsername(name, userId);
      const chosenLevel = level || (extraRoles.includes("Teacher") ? TEACHER_LEVEL : DEFAULT_LEVEL);
      const danceSkills: Record<string, { level: string }> = {};
      for (const style of allStyles) danceSkills[style.trim().toLowerCase()] = { level: chosenLevel };
      const danceStyles = Object.keys(danceSkills);
      const roles = Array.from(new Set(["Social Dancer", ...extraRoles]));

      const payload = {
        user_id: userId,
        auth_user_id: userId,
        display_name: name,
        username,
        city: city.trim(),
        country: country.trim(),
        roles,
        languages: [] as string[],
        interests: [] as string[],
        availability: [] as string[],
        dance_styles: danceStyles,
        dance_skills: danceSkills,
        has_other_style: danceStyles.some((key) => !CORE_STYLE_KEYS.has(key)),
        avatar_path: null,
        avatar_status: "pending",
      };

      let res = await supabase.from("profiles").upsert({ ...payload, gender: "prefer_not_to_say" }, { onConflict: "user_id" });
      if (res.error && /gender/i.test(res.error.message)) {
        res = await supabase.from("profiles").upsert(payload, { onConflict: "user_id" });
      }
      if (res.error) throw new Error(mapUsernameServerError(res.error.message));

      const session = await supabase.auth.getSession();
      const token = session.data.session?.access_token ?? "";
      if (token) {
        void fetch("/api/onboarding/welcome-email", { method: "POST", headers: { Authorization: `Bearer ${token}` } }).catch(() => null);
      }
      clearOnboardingDraft();
      // Back to where they came from (e.g. a teacher's Dance Page to book a class), else the welcome screen.
      router.replace(takeReturnPath() ?? "/onboarding/welcome");
    } catch (err: unknown) {
      setError(err instanceof Error ? toUserMessage(err.message) : "Could not create your profile. Please try again.");
      setSaving(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#0A0A0A] text-[#E0E0E0]">
      <header className="mx-auto flex h-14 max-w-xl items-center justify-between px-5">
        <Link href="/" className="select-none">
          <Image src="/branding/CONXION-3-tight.png" alt="ConXion" width={120} height={30} priority className="block h-8 w-auto" />
        </Link>
        <span className="text-xs text-white/40">About 30 seconds</span>
      </header>

      <main className="mx-auto max-w-xl px-5 pb-16 pt-4">
        <h1 className="text-3xl font-black tracking-tight text-white">Welcome to ConXion</h1>
        <p className="mt-2 text-sm text-white/60">Tell us where and what you dance. You can add a photo and the rest later.</p>

        {!ready ? (
          <div className="mt-8 space-y-4 animate-pulse">
            <div className="h-12 rounded-xl bg-white/5" />
            <div className="h-12 rounded-xl bg-white/5" />
            <div className="h-24 rounded-xl bg-white/5" />
          </div>
        ) : (
          <div className="mt-8 space-y-7">
            <div>
              <label className="text-xs font-semibold uppercase tracking-wider text-white/70">Your name</label>
              <input
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value.slice(0, 48))}
                placeholder="How dancers will see you"
                autoComplete="name"
                className={`mt-2 ${FIELD}`}
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="text-xs font-semibold uppercase tracking-wider text-white/70">Country</label>
                <div className="mt-2 sm:hidden">
                  <SearchableMobileSelect
                    label="Country"
                    value={country}
                    options={countryNames}
                    placeholder="Select country..."
                    searchPlaceholder="Search countries..."
                    onSelect={(next) => {
                      setCountry(next);
                      setCity("");
                    }}
                    buttonClassName={FIELD}
                  />
                </div>
                <select
                  value={country}
                  onChange={(e) => {
                    setCountry(e.target.value);
                    setCity("");
                  }}
                  className={`mt-2 hidden sm:block ${FIELD}`}
                >
                  <option value="" disabled>
                    Select country…
                  </option>
                  {countryNames.map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-semibold uppercase tracking-wider text-white/70">City</label>
                <div className="mt-2 sm:hidden">
                  <SearchableMobileSelect
                    label="City"
                    value={city}
                    options={cityNames}
                    placeholder={!country ? "Select country first" : loadingCities ? "Loading cities..." : "Select or type your city"}
                    searchPlaceholder="Search cities..."
                    disabled={!country}
                    allowCustomValue={Boolean(country)}
                    customValueLabel={(value) => `Use "${value}"`}
                    emptyMessage={!country ? "Choose a country first." : loadingCities ? "Loading cities..." : "No cities found."}
                    onSelect={setCity}
                    buttonClassName={FIELD}
                  />
                </div>
                {country && cityNames.length === 0 ? (
                  <input
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    placeholder={loadingCities ? "Loading cities..." : "Type your city…"}
                    className={`mt-2 hidden sm:block ${FIELD}`}
                  />
                ) : (
                  <select value={city} onChange={(e) => setCity(e.target.value)} disabled={!country} className={`mt-2 hidden sm:block ${FIELD}`}>
                    <option value="" disabled>
                      {!country ? "Select country first" : "Select city…"}
                    </option>
                    {cityNames.map((n, i) => (
                      <option key={`${n}-${i}`} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>

            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-white/70">What do you dance?</div>
              <div className="mt-3 flex flex-wrap gap-2">
                {STYLES.map((style) => (
                  <button key={style} type="button" onClick={() => setStyles((prev) => toggle(prev, style))} className={chipClass(styles.includes(style))}>
                    {style}
                  </button>
                ))}
                <button type="button" onClick={() => setOtherOn((v) => !v)} className={chipClass(otherOn)}>
                  Other
                </button>
              </div>
              {otherOn ? (
                <input
                  value={otherStyle}
                  onChange={(e) => setOtherStyle(e.target.value.slice(0, 40))}
                  placeholder="e.g. West Coast Swing"
                  className={`mt-3 ${FIELD}`}
                />
              ) : null}
            </div>

            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-white/70">
                How long have you been dancing? <span className="normal-case text-white/40">(optional)</span>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {LEVELS.map((l) => (
                  <button key={l.value} type="button" onClick={() => setLevel((prev) => (prev === l.value ? "" : l.value))} className={chipClass(level === l.value)}>
                    {l.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-white/70">
                Anything else? <span className="normal-case text-white/40">(optional)</span>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {EXTRA_ROLES.map((r) => (
                  <button key={r.value} type="button" onClick={() => setExtraRoles((prev) => toggle(prev, r.value))} className={chipClass(extraRoles.includes(r.value))}>
                    {r.label}
                  </button>
                ))}
              </div>
            </div>

            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-4">
              <input type="checkbox" checked={adult} onChange={(e) => setAdult(e.target.checked)} className="mt-0.5 h-5 w-5 accent-[#00F5FF]" />
              <span className="text-sm text-white/80">
                I&apos;m 18 or older and agree to the{" "}
                <Link href="/terms" className="underline hover:text-white" target="_blank">
                  Terms
                </Link>{" "}
                and{" "}
                <Link href="/privacy" className="underline hover:text-white" target="_blank">
                  Privacy Policy
                </Link>
                .
              </span>
            </label>

            {error ? <div className="rounded-xl border border-[#FF4D6D]/40 bg-[#FF4D6D]/10 px-4 py-3 text-sm text-[#FFB3C1]">{error}</div> : null}

            <button
              type="button"
              onClick={() => void submit()}
              disabled={!canSubmit}
              className={[
                "w-full rounded-full py-4 text-base font-black transition-opacity",
                canSubmit ? "text-[#0A0A0A]" : "cursor-not-allowed bg-white/10 text-white/40",
              ].join(" ")}
              style={canSubmit ? { backgroundImage: "linear-gradient(90deg, #00F5FF 0%, #FF00FF 100%)" } : undefined}
            >
              {saving ? "Creating your profile…" : "Start dancing"}
            </button>
            {!canSubmit && !saving ? (
              <p className="-mt-4 text-center text-xs text-white/40">Name, city, at least one style and the 18+ box.</p>
            ) : null}
          </div>
        )}
      </main>
    </div>
  );
}
