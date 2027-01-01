"use client";

// Dance Page in 3 steps: who you are (pre-filled from the profile), what you offer (ready-made
// services with prices), when students can book (days + hours → open slots for 8 weeks).
// A Dance Page only goes public with a photo (it's a shop window for strangers); without one it's
// saved as a draft and goes live as soon as a photo is added.
// Ends with a live, shareable link. The full editor stays at /me/edit/teacher-profile for extras.

import { saveWeeklyHours } from "@/components/teacher/WeeklyHoursEditor";
import Image from "next/image";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase/client";
import { EARLY_ACCESS_ENABLED } from "@/lib/billing/early-access";
import { DANCE_PAGE_NAME, dancePagePath, resolveDancePageLabel, type DancePageLabel } from "@/lib/dance-page";
import { serializeTeacherInfoContent, type TeacherInfoBlockKind } from "@/lib/teacher-info/types";
import { hasProfilePhoto } from "@/lib/profile/photo-nudge";
import { resolveAvatarUrl } from "@/lib/avatar-storage";
import { toUserMessage } from "@/lib/errors/user-message";

const FIELD =
  "w-full rounded-xl border border-white/10 bg-[#121212] px-4 py-3 text-left text-sm text-[#E0E0E0] outline-none focus:border-[#00F5FF]/60 focus:ring-1 focus:ring-[#00F5FF]/30 disabled:opacity-50";
const GRADIENT = { backgroundImage: "linear-gradient(90deg, #00F5FF 0%, #FF00FF 100%)" };

function chipClass(active: boolean) {
  return [
    "rounded-full border px-4 py-2 text-sm font-semibold transition-colors",
    active ? "border-[#00F5FF] bg-[#00F5FF]/15 text-white" : "border-white/15 bg-white/[0.03] text-white/70 hover:border-white/30",
  ].join(" ");
}

const ROLE_CHOICES: Array<{ label: DancePageLabel; hint: string }> = [
  { label: "Teacher", hint: "Classes and private lessons" },
  { label: "DJ", hint: "Sets at socials and festivals" },
  { label: "Organizer", hint: "Socials, parties, festivals" },
  { label: "Performer", hint: "Shows and performances" },
  { label: "Studio Owner", hint: "A dance school or studio" },
  { label: "Social Dancer", hint: "Just here to dance" },
];

type Offer = { key: string; kind: TeacherInfoBlockKind; title: string; summary: string; price: string; on: boolean };
const DEFAULT_OFFERS: Offer[] = [
  { key: "private", kind: "private_class", title: "Private class – 1 hour", summary: "One-on-one class tailored to your level and goals.", price: "50 EUR / session", on: true },
  { key: "package", kind: "private_class", title: "5 private classes", summary: "Five classes with a plan, to make real progress.", price: "225 EUR", on: false },
  { key: "group", kind: "group_class", title: "Group class (drop-in)", summary: "Join one of my regular group classes.", price: "15 EUR", on: false },
  { key: "workshop", kind: "workshop", title: "Workshops", summary: "Themed workshops for studios, socials and festivals.", price: "From 25 EUR", on: false },
];

const WEEKDAYS = [
  { key: 1, short: "Mon" },
  { key: 2, short: "Tue" },
  { key: 3, short: "Wed" },
  { key: 4, short: "Thu" },
  { key: 5, short: "Fri" },
  { key: 6, short: "Sat" },
  { key: 0, short: "Sun" },
];
const HOURS = Array.from({ length: 33 }, (_, i) => {
  const minutes = 7 * 60 + i * 30; // 07:00 … 23:00
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
});
const WEEKS_AHEAD = 8;

function localDateKey(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Center-crops to a square and scales to 800px JPEG, like the profile editor's avatar crop. */
async function squareJpeg(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new window.Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not read that image."));
      el.src = url;
    });
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    const size = Math.min(800, side);
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Could not process that image.");
    ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, size, size);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not process that image."))), "image/jpeg", 0.88)
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

function suggestedHeadline(label: DancePageLabel, styles: string[], city: string) {
  const styleText = styles.slice(0, 2).join(" & ");
  const where = city ? ` in ${city}` : "";
  switch (label) {
    case "Teacher":
      return `${styleText ? `${styleText} teacher` : "Dance teacher"}${where}`;
    case "DJ":
      return `${styleText ? `${styleText} DJ` : "Dance DJ"}${where}`;
    case "Organizer":
      return `Organizing ${styleText ? `${styleText} ` : "dance "}events${where}`;
    case "Performer":
      return `${styleText ? `${styleText} ` : "Dance "}performer${where}`;
    case "Studio Owner":
      return `Dance studio${where}`;
    default:
      return `${styleText ? `${styleText} dancer` : "Dancer"}${where}`;
  }
}

type ProfileRow = {
  user_id: string;
  username: string | null;
  display_name: string | null;
  avatar_url: string | null;
  avatar_path: string | null;
  city: string | null;
  country: string | null;
  roles: string[] | null;
  languages: string[] | null;
  dance_styles: string[] | null;
};

export default function DancePageSetup() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState<ProfileRow | null>(null);
  const [step, setStep] = useState(1);
  const [label, setLabel] = useState<DancePageLabel>("Teacher");
  const [headline, setHeadline] = useState("");
  const [headlineTouched, setHeadlineTouched] = useState(false);
  const [bio, setBio] = useState("");
  const [offers, setOffers] = useState<Offer[]>(DEFAULT_OFFERS);
  const [existingTitles, setExistingTitles] = useState<Set<string>>(new Set());
  const [days, setDays] = useState<number[]>([2, 4]);
  const [from, setFrom] = useState("18:00");
  const [to, setTo] = useState("20:00");
  const [skipSlots, setSkipSlots] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ url: string; slots: number; services: number; published: boolean } | null>(null);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState(false);

  const isTeacher = label === "Teacher";
  const totalSteps = isTeacher ? 3 : 1;
  const styles = useMemo(
    () => (profile?.dance_styles ?? []).map((s) => s.charAt(0).toUpperCase() + s.slice(1)).filter(Boolean),
    [profile]
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data: auth } = await supabase.auth.getUser();
      const user = auth.user;
      if (!user) {
        router.replace(`/auth?next=${encodeURIComponent("/me/dance-page/setup")}`);
        return;
      }
      const [profileRes, teacherRes, blocksRes] = await Promise.all([
        supabase
          .from("profiles")
          .select("user_id,username,display_name,avatar_url,avatar_path,city,country,roles,languages,dance_styles")
          .eq("user_id", user.id)
          .maybeSingle(),
        supabase.from("teacher_profiles").select("headline,bio,page_label").eq("user_id", user.id).maybeSingle(),
        supabase.from("teacher_info_blocks").select("title").eq("user_id", user.id),
      ]);
      if (cancelled) return;
      if (!profileRes.data) {
        router.replace("/onboarding/start");
        return;
      }
      const p = profileRes.data as ProfileRow;
      const t = (teacherRes.data ?? null) as { headline?: string | null; bio?: string | null; page_label?: string | null } | null;
      const initialLabel = resolveDancePageLabel(t?.page_label, p.roles);
      setProfile(p);
      setPhotoUrl(hasProfilePhoto(p) ? resolveAvatarUrl({ avatarUrl: p.avatar_url, avatarPath: p.avatar_path }) : null);
      setLabel(initialLabel === "Artist" || initialLabel === "Competitor" ? "Performer" : initialLabel);
      if (t?.headline) {
        setHeadline(t.headline);
        setHeadlineTouched(true);
      }
      setBio(t?.bio ?? "");
      setExistingTitles(new Set(((blocksRes.data ?? []) as Array<{ title: string }>).map((b) => b.title.trim().toLowerCase())));
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [router]);

  // Each step (and the final screen) starts at the top, especially on phones.
  const doneKey = done ? (done.published ? "live" : "draft") : "editing";
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [step, doneKey]);

  // Keep the suggested headline in sync with the role until they type their own.
  const shownHeadline = headlineTouched ? headline : suggestedHeadline(label, styles, profile?.city ?? "");

  const slotDates = useMemo(() => {
    if (skipSlots || days.length === 0 || to <= from) return [] as string[];
    const out: string[] = [];
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    for (let i = 1; i <= WEEKS_AHEAD * 7; i += 1) {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      if (days.includes(d.getDay())) out.push(localDateKey(d));
    }
    return out;
  }, [days, from, to, skipSlots]);

  async function uploadPhoto(file: File) {
    setUploading(true);
    setPhotoError(null);
    try {
      if (!file.type.startsWith("image/")) throw new Error("Choose a photo (JPG or PNG).");
      const blob = await squareJpeg(file);
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error("Please sign in again.");
      const form = new FormData();
      form.append("file", new File([blob], "avatar.jpg", { type: "image/jpeg" }));
      const res = await fetch("/api/profile/avatar", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form });
      const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; url?: string } | null;
      if (!res.ok || !json?.ok || !json.url) throw new Error(json?.error ?? "Upload failed.");
      setPhotoUrl(json.url);
      // Saved as a draft earlier? The photo was the only thing missing: go live now.
      if (done && !done.published && profile) {
        const { error: publishError } = await supabase
          .from("teacher_profiles")
          .update({ is_public: true, updated_at: new Date().toISOString() })
          .eq("user_id", profile.user_id);
        if (publishError) throw new Error(publishError.message);
        setDone({ ...done, published: true });
      }
    } catch (e) {
      setPhotoError(e instanceof Error ? toUserMessage(e.message) : "Upload failed.");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function finish() {
    if (!profile) return;
    setSaving(true);
    setError(null);
    try {
      const now = new Date().toISOString();
      // Picking "Teacher" makes them a teacher everywhere: booking, questions to teachers, the badge.
      const roles = profile.roles ?? [];
      if (isTeacher && !roles.some((r) => ["teacher", "instructor"].includes(r.trim().toLowerCase()))) {
        const { error: rolesError } = await supabase
          .from("profiles")
          .update({ roles: [...roles, "Teacher"] })
          .eq("user_id", profile.user_id);
        if (rolesError) throw new Error(rolesError.message);
      }
      const trial = EARLY_ACCESS_ENABLED
        ? {}
        : { teacher_profile_trial_started_at: now, teacher_profile_trial_ends_at: new Date(Date.now() + 60 * 24 * 60 * 60 * 1000).toISOString() };
      const { error: pageError } = await supabase.from("teacher_profiles").upsert(
        {
          user_id: profile.user_id,
          teacher_profile_enabled: true,
          // Public only with a photo; otherwise a draft that goes live once a photo is added.
          is_public: Boolean(photoUrl),
          page_label: label,
          headline: shownHeadline.trim().slice(0, 120) || null,
          bio: bio.trim().slice(0, 1000) || null,
          base_city: profile.city ?? null,
          base_country: profile.country ?? null,
          languages: profile.languages ?? [],
          updated_at: now,
          ...trial,
        },
        { onConflict: "user_id" }
      );
      if (pageError) throw new Error(pageError.message);

      let services = 0;
      let slots = 0;
      if (isTeacher) {
        const newOffers = offers.filter((o) => o.on && o.title.trim() && !existingTitles.has(o.title.trim().toLowerCase()));
        if (newOffers.length > 0) {
          const { error: blocksError } = await supabase.from("teacher_info_blocks").insert(
            newOffers.map((o, index) => ({
              user_id: profile.user_id,
              kind: o.kind,
              title: o.title.trim(),
              short_summary: o.summary,
              content_json: serializeTeacherInfoContent({ priceText: o.price.trim() || null }),
              is_active: true,
              position: existingTitles.size + index,
            }))
          );
          if (blocksError) throw new Error(blocksError.message);
          services = newOffers.length;
        }
        // Lets students ask for a class even when no slot fits.
        await supabase.from("teacher_info_profiles").upsert({ user_id: profile.user_id, is_enabled: true }, { onConflict: "user_id" });

        if (slotDates.length > 0) {
          // Weekly hours: the slots keep extending 8 weeks ahead on their own.
          try {
            await saveWeeklyHours(
              profile.user_id,
              days.map((weekday) => ({ weekday, start: from, end: to }))
            );
          } catch {
            // Weekly hours not available yet (SQL not run): fall back to 8 weeks of one-off slots.
            const { error: slotsError } = await supabase.from("teacher_session_availability").upsert(
              slotDates.map((date) => ({
                teacher_id: profile.user_id,
                availability_date: date,
                start_time: from,
                end_time: to,
                is_available: true,
                note: null,
              })),
              { onConflict: "teacher_id,availability_date,start_time,end_time" }
            );
            if (slotsError) throw new Error(slotsError.message);
          }
          slots = slotDates.length;
        }
      }

      const path = dancePagePath({ username: profile.username, userId: profile.user_id });
      setDone({ url: `${window.location.origin}${path}`, slots, services, published: Boolean(photoUrl) });
    } catch (e) {
      setError(e instanceof Error ? toUserMessage(e.message) : "Could not save your Dance Page.");
    } finally {
      setSaving(false);
    }
  }

  async function copyLink() {
    if (!done) return;
    try {
      await navigator.clipboard.writeText(done.url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  async function shareLink() {
    if (!done) return;
    if (navigator.share) {
      try {
        await navigator.share({ title: `${profile?.display_name ?? "My"} · ${DANCE_PAGE_NAME}`, url: done.url });
        return;
      } catch {
        /* cancelled */
      }
    }
    await copyLink();
  }

  const primaryButton = (text: string, onClick: () => void, disabled = false) => (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={[
        "w-full rounded-full py-4 text-base font-black transition-opacity",
        disabled ? "cursor-not-allowed bg-white/10 text-white/40" : "text-[#0A0A0A]",
      ].join(" ")}
      style={disabled ? undefined : GRADIENT}
    >
      {text}
    </button>
  );

  return (
    <div className="min-h-screen bg-[#0A0A0A] text-[#E0E0E0]">
      <header className="mx-auto flex h-14 max-w-xl items-center justify-between px-5">
        <Link href="/events" className="select-none">
          <Image src="/branding/CONXION-3-tight.png" alt="ConXion" width={120} height={30} priority className="block h-8 w-auto" />
        </Link>
        {!done && !loading ? (
          <span className="text-xs text-white/40">
            Step {Math.min(step, totalSteps)} of {totalSteps}
          </span>
        ) : null}
      </header>

      <main className="mx-auto max-w-xl px-5 pb-16 pt-4">
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void uploadPhoto(file);
          }}
        />
        {loading ? (
          <div className="mt-8 space-y-4 animate-pulse">
            <div className="h-10 w-2/3 rounded-xl bg-white/5" />
            <div className="h-24 rounded-xl bg-white/5" />
            <div className="h-12 rounded-xl bg-white/5" />
          </div>
        ) : done && !done.published ? (
          <section>
            <p className="text-sm font-semibold uppercase tracking-[0.16em] text-amber-300">Saved as a draft</p>
            <h1 className="mt-2 text-3xl font-black tracking-tight text-white">One thing left: your photo</h1>
            <p className="mt-2 text-sm text-white/60">
              Everything else is saved. Add a photo and your {DANCE_PAGE_NAME} goes live straight away. Pages without a face aren&apos;t
              shown to students.
            </p>
            <div className="mt-8 space-y-3">
              {primaryButton(uploading ? "Uploading…" : "Add a photo and publish", () => fileRef.current?.click(), uploading)}
              {photoError ? <p className="text-center text-sm text-rose-300">{photoError}</p> : null}
              <Link href="/events" className="block w-full py-2 text-center text-sm font-semibold text-white/50 hover:text-white">
                Later
              </Link>
            </div>
          </section>
        ) : done ? (
          <section>
            <p className="text-sm font-semibold uppercase tracking-[0.16em] text-[#00F5FF]">You&apos;re live</p>
            <h1 className="mt-2 text-3xl font-black tracking-tight text-white">Your {DANCE_PAGE_NAME} is ready</h1>
            <p className="mt-2 text-sm text-white/60">
              {isTeacher
                ? done.slots > 0
                  ? `Students can book you on ${done.slots} open dates over the next ${WEEKS_AHEAD} weeks, or ask you for a class.`
                  : "Students can ask you for a class. Add open slots any time so they can book directly."
                : "Share it anywhere: your Instagram bio, WhatsApp, event posts."}
            </p>
            <div className="mt-6 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
              <p className="text-xs text-white/40">Your link</p>
              <p className="mt-1 break-all text-sm font-semibold text-white">{done.url.replace(/^https?:\/\//, "")}</p>
            </div>
            <div className="mt-6 space-y-3">
              {primaryButton(copied ? "Link copied" : "Copy link", () => void copyLink())}
              <button
                type="button"
                onClick={() => void shareLink()}
                className="w-full rounded-full border border-white/15 py-3.5 text-sm font-bold text-white hover:bg-white/[0.05]"
              >
                Share (Instagram, WhatsApp…)
              </button>
              <a href={done.url} className="block w-full rounded-full py-3 text-center text-sm font-semibold text-[#00F5FF]">
                Open my {DANCE_PAGE_NAME}
              </a>
            </div>
            <p className="mt-8 text-center text-xs text-white/40">
              Want videos, competitions or references?{" "}
              <Link href="/me/edit/teacher-profile" className="font-semibold text-white/70 underline-offset-2 hover:underline">
                Add more in the full editor
              </Link>
            </p>
          </section>
        ) : step === 1 ? (
          <section>
            <h1 className="text-3xl font-black tracking-tight text-white">Your {DANCE_PAGE_NAME}</h1>
            <p className="mt-2 text-sm text-white/60">One link for your dancing. Takes about a minute.</p>

            <div className="mt-6 rounded-2xl border border-white/10 bg-white/[0.03] p-3">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  disabled={uploading}
                  aria-label={photoUrl ? "Change photo" : "Add a photo"}
                  className={[
                    "relative flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-full",
                    photoUrl ? "" : "border-2 border-dashed border-[#00F5FF]/60 bg-[#00F5FF]/[0.06]",
                  ].join(" ")}
                >
                  {photoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={photoUrl} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <span className="material-symbols-outlined text-[24px] text-[#00F5FF]">add_a_photo</span>
                  )}
                  {uploading ? <span className="absolute inset-0 flex items-center justify-center bg-black/60 text-[10px] font-bold">…</span> : null}
                </button>
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-white">{profile?.display_name || "You"}</p>
                  <p className="truncate text-xs text-white/50">
                    {[profile?.city, styles.join(", ")].filter(Boolean).join(" · ") || "From your profile"}
                  </p>
                  <button type="button" onClick={() => fileRef.current?.click()} className="mt-0.5 text-xs font-semibold text-[#00F5FF]">
                    {uploading ? "Uploading…" : photoUrl ? "Change photo" : "Add a photo"}
                  </button>
                </div>
              </div>
              {!photoUrl ? (
                <p className="mt-3 text-xs text-white/50">
                  Needed to publish. Students book teachers they can see: a clear photo of your face works best.
                </p>
              ) : null}
              {photoError ? <p className="mt-2 text-xs text-rose-300">{photoError}</p> : null}
            </div>

            <div className="mt-7">
              <p className="text-xs font-semibold uppercase tracking-wider text-white/70">I&apos;m mainly a</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {ROLE_CHOICES.map((role) => (
                  <button key={role.label} type="button" onClick={() => setLabel(role.label)} className={chipClass(label === role.label)}>
                    {role.label}
                  </button>
                ))}
              </div>
              <p className="mt-2 text-xs text-white/40">{ROLE_CHOICES.find((r) => r.label === label)?.hint}</p>
            </div>

            <div className="mt-7">
              <label className="text-xs font-semibold uppercase tracking-wider text-white/70">Headline</label>
              <input
                value={shownHeadline}
                onChange={(e) => {
                  setHeadlineTouched(true);
                  setHeadline(e.target.value.slice(0, 120));
                }}
                placeholder="e.g. Bachata teacher in Tallinn"
                className={`mt-2 ${FIELD}`}
              />
            </div>

            <div className="mt-6">
              <label className="text-xs font-semibold uppercase tracking-wider text-white/70">
                About you <span className="font-normal normal-case tracking-normal text-white/40">(optional)</span>
              </label>
              <textarea
                value={bio}
                onChange={(e) => setBio(e.target.value.slice(0, 1000))}
                rows={3}
                placeholder="How long you've danced, what you love teaching, where people find you."
                className={`mt-2 resize-none ${FIELD}`}
              />
            </div>

            {error ? <p className="mt-4 text-sm text-rose-300">{error}</p> : null}
            <div className="mt-8">
              {isTeacher
                ? primaryButton("Next: what you offer", () => setStep(2), !shownHeadline.trim())
                : primaryButton(saving ? "Saving…" : photoUrl ? "Publish my page" : "Save draft", () => void finish(), saving || uploading || !shownHeadline.trim())}
            </div>
          </section>
        ) : step === 2 ? (
          <section>
            <h1 className="text-3xl font-black tracking-tight text-white">What you offer</h1>
            <p className="mt-2 text-sm text-white/60">Tap to add, and set your price. You can change these any time.</p>

            <div className="mt-6 space-y-3">
              {offers.map((o) => {
                const exists = existingTitles.has(o.title.trim().toLowerCase());
                return (
                  <div
                    key={o.key}
                    className={[
                      "rounded-2xl border p-4 transition-colors",
                      o.on || exists ? "border-[#00F5FF]/40 bg-[#00F5FF]/[0.06]" : "border-white/10 bg-white/[0.02]",
                    ].join(" ")}
                  >
                    <button
                      type="button"
                      disabled={exists}
                      onClick={() => setOffers((prev) => prev.map((x) => (x.key === o.key ? { ...x, on: !x.on } : x)))}
                      className="flex w-full items-start gap-3 text-left"
                    >
                      <span
                        className={[
                          "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border",
                          o.on || exists ? "border-[#00F5FF] bg-[#00F5FF] text-[#0A0A0A]" : "border-white/30",
                        ].join(" ")}
                      >
                        {o.on || exists ? <span className="material-symbols-outlined text-[16px]">check</span> : null}
                      </span>
                      <span className="min-w-0">
                        <span className="block text-[15px] font-bold text-white">{o.title}</span>
                        <span className="block text-xs text-white/50">{exists ? "Already on your page" : o.summary}</span>
                      </span>
                    </button>
                    {o.on && !exists ? (
                      <input
                        value={o.price}
                        onChange={(e) => setOffers((prev) => prev.map((x) => (x.key === o.key ? { ...x, price: e.target.value.slice(0, 40) } : x)))}
                        placeholder="Price, e.g. 50 EUR"
                        className={`mt-3 ${FIELD}`}
                      />
                    ) : null}
                  </div>
                );
              })}
            </div>

            <div className="mt-8 space-y-3">
              {primaryButton("Next: when students can book", () => setStep(3))}
              <button type="button" onClick={() => setStep(1)} className="w-full py-2 text-sm font-semibold text-white/50 hover:text-white">
                Back
              </button>
            </div>
          </section>
        ) : (
          <section>
            <h1 className="text-3xl font-black tracking-tight text-white">When can students book?</h1>
            <p className="mt-2 text-sm text-white/60">
              Pick your usual days and hours. We&apos;ll open them for the next {WEEKS_AHEAD} weeks. Students send a request, and you accept or
              decline.
            </p>

            <div className={skipSlots ? "pointer-events-none mt-6 opacity-40" : "mt-6"}>
              <p className="text-xs font-semibold uppercase tracking-wider text-white/70">Days</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {WEEKDAYS.map((d) => (
                  <button
                    key={d.key}
                    type="button"
                    onClick={() => setDays((prev) => (prev.includes(d.key) ? prev.filter((x) => x !== d.key) : [...prev, d.key]))}
                    className={chipClass(days.includes(d.key))}
                  >
                    {d.short}
                  </button>
                ))}
              </div>
              <div className="mt-6 grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold uppercase tracking-wider text-white/70">From</label>
                  <select value={from} onChange={(e) => setFrom(e.target.value)} className={`mt-2 ${FIELD}`}>
                    {HOURS.slice(0, -1).map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-xs font-semibold uppercase tracking-wider text-white/70">To</label>
                  <select value={to} onChange={(e) => setTo(e.target.value)} className={`mt-2 ${FIELD}`}>
                    {HOURS.slice(1).map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              {to <= from ? <p className="mt-2 text-xs text-rose-300">&quot;To&quot; has to be after &quot;From&quot;.</p> : null}
              {!skipSlots && slotDates.length > 0 ? (
                <p className="mt-3 text-xs text-white/50">
                  Every {WEEKDAYS.filter((d) => days.includes(d.key)).map((d) => d.short).join(", ")}, {from}–{to}. Repeats every week; change it anytime.
                </p>
              ) : null}
            </div>

            <label className="mt-6 flex items-center gap-3 text-sm text-white/70">
              <input type="checkbox" checked={skipSlots} onChange={(e) => setSkipSlots(e.target.checked)} className="h-4 w-4 accent-[#00F5FF]" />
              Skip for now: students can still ask me for a class
            </label>

            {error ? <p className="mt-4 text-sm text-rose-300">{error}</p> : null}
            <div className="mt-8 space-y-3">
              {primaryButton(
                saving ? "Saving…" : photoUrl ? "Publish my page" : "Save draft",
                () => void finish(),
                saving || uploading || (!skipSlots && (days.length === 0 || to <= from))
              )}
              {!photoUrl ? (
                <p className="text-center text-xs text-white/40">No photo yet: we&apos;ll save everything and publish when you add one.</p>
              ) : null}
              <button type="button" onClick={() => setStep(2)} className="w-full py-2 text-sm font-semibold text-white/50 hover:text-white">
                Back
              </button>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
