"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase/client";
import { normalizeHostingSleepingArrangement, type HostingSleepingArrangement } from "@/lib/hosting/preferences";
import EventCoverCropDialog from "@/components/events/EventCoverCropDialog";

const SPACES: Array<{ value: HostingSleepingArrangement; label: string; icon: string }> = [
  { value: "sofa", label: "Couch", icon: "weekend" },
  { value: "shared_room", label: "Spare room", icon: "bed" },
  { value: "private_room", label: "Private space", icon: "door_front" },
  { value: "floor_space", label: "Floor / mattress", icon: "airline_seat_flat" },
];
const NOTE_LIMIT = 300;

/** Shrink to max 1600px JPEG before upload. */
async function shrink(file: File): Promise<File> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
  if (!blob) throw new Error("Could not read the photo.");
  return new File([blob], "place.jpg", { type: "image/jpeg" });
}

export default function HostingSetupPage() {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const [canHost, setCanHost] = useState(true);
  const [space, setSpace] = useState<HostingSleepingArrangement>("sofa");
  const [guests, setGuests] = useState(1);
  const [note, setNote] = useState("");
  const [photo, setPhoto] = useState<string | null>(null);
  const [photoStatus, setPhotoStatus] = useState<string | null>(null);
  const [pendingPhoto, setPendingPhoto] = useState<File | null>(null);
  const [city, setCity] = useState("");
  const [avatarApproved, setAvatarApproved] = useState(true);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const { data: auth } = await supabase.auth.getUser();
      if (!auth.user) {
        router.replace(`/auth?next=${encodeURIComponent("/me/hosting")}`);
        return;
      }
      const { data: session } = await supabase.auth.getSession();
      const { data } = await supabase
        .from("profiles")
        .select("can_host,hosting_status,max_guests,hosting_sleeping_arrangement,hosting_notes,hosting_photo_url,hosting_photo_status,avatar_url,avatar_status,city,country")
        .eq("user_id", auth.user.id)
        .maybeSingle();
      if (cancelled) return;
      setUserId(auth.user.id);
      setToken(session.session?.access_token ?? null);
      const p = (data ?? {}) as Record<string, unknown>;
      // Someone who set hosting up before and switched it off sees it off; everyone else starts with it on.
      const setUpBefore = Boolean(p.hosting_photo_url || p.hosting_notes);
      setCanHost(p.can_host === true || !setUpBefore);
      const arrangement = normalizeHostingSleepingArrangement(p.hosting_sleeping_arrangement);
      if (SPACES.some((s) => s.value === arrangement)) setSpace(arrangement);
      if (typeof p.max_guests === "number" && p.max_guests > 0) setGuests(Math.min(4, p.max_guests));
      if (typeof p.hosting_notes === "string") setNote(p.hosting_notes);
      if (typeof p.hosting_photo_url === "string" && p.hosting_photo_url) setPhoto(p.hosting_photo_url);
      setPhotoStatus(typeof p.hosting_photo_status === "string" ? p.hosting_photo_status : null);
      setAvatarApproved(p.avatar_status !== "rejected");
      setCity([p.city, p.country].filter((x) => typeof x === "string" && x).join(", "));
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [router]);

  async function uploadPhoto(file: File | null) {
    if (!file || !token) return;
    setUploading(true);
    setMessage(null);
    try {
      const form = new FormData();
      form.append("file", await shrink(file));
      form.append("prefix", "hosting-photo");
      const res = await fetch("/api/uploads/cover", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form });
      const json = (await res.json().catch(() => null)) as { ok?: boolean; url?: string; error?: string } | null;
      if (!json?.ok || !json.url) throw new Error(json?.error ?? "Photo upload failed.");
      setPhoto(json.url);
      setPhotoStatus("pending");
    } catch (e) {
      setMessage({ tone: "error", text: e instanceof Error ? e.message : "Photo upload failed." });
    } finally {
      setUploading(false);
    }
  }

  async function save() {
    if (!userId) return;
    setSaving(true);
    setMessage(null);
    const { error } = await supabase
      .from("profiles")
      .update({
        can_host: canHost,
        hosting_status: canHost ? "available" : "inactive",
        max_guests: guests,
        hosting_sleeping_arrangement: space,
        hosting_notes: note.trim() || null,
        hosting_photo_url: photo,
      } as never)
      .eq("user_id", userId);
    setSaving(false);
    if (error) {
      setMessage({ tone: "error", text: error.message });
      return;
    }
    setMessage({
      tone: "ok",
      text: !canHost
        ? "Hosting is off. You're not listed."
        : avatarApproved
          ? "You're listed as a host. Travelling dancers can ask to stay; you choose who."
          : "Saved. Your profile photo was removed by our team; upload a new one to show up in Hosts.",
    });
  }

  const chip = (on: boolean) =>
    [
      "flex items-center justify-center gap-2 rounded-2xl border px-3 py-3 text-sm font-semibold transition",
      on ? "border-cyan-300/50 bg-cyan-300/15 text-cyan-100" : "border-white/10 bg-white/[0.03] text-white/60 hover:border-white/20",
    ].join(" ");

  return (
    <main className="mx-auto w-full max-w-xl px-4 pb-24 pt-6 sm:pt-10">
      <Link href="/connections?mode=hosts" className="inline-flex items-center gap-1 text-sm text-white/50 hover:text-white">
        <span className="material-symbols-outlined text-[18px]">arrow_back</span>
        Hosts
      </Link>
      <h1 className="mt-3 text-3xl font-black text-white">Host dancers</h1>
      <p className="mt-2 text-sm text-white/60">
        Dancers travelling to {city || "your city"} for socials and festivals can ask to stay with you. Every request comes to your Messages, and you choose who.
      </p>

      {loading ? (
        <div className="mt-8 space-y-3">
          <div className="h-14 animate-pulse rounded-2xl bg-white/[0.05]" />
          <div className="h-48 animate-pulse rounded-2xl bg-white/[0.05]" />
        </div>
      ) : (
        <div className="mt-8 space-y-7">
          <button
            type="button"
            onClick={() => setCanHost((v) => !v)}
            aria-pressed={canHost}
            className="flex w-full items-center justify-between rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-4 text-left"
          >
            <span>
              <span className="block text-base font-bold text-white">I can host</span>
              <span className="block text-xs text-white/50">{canHost ? "You show up in Hosts in Discover." : "Hidden from Hosts."}</span>
            </span>
            <span className={`relative h-7 w-12 rounded-full transition ${canHost ? "bg-cyan-400" : "bg-white/15"}`}>
              <span className={`absolute top-1 h-5 w-5 rounded-full bg-white transition-all ${canHost ? "left-6" : "left-1"}`} />
            </span>
          </button>

          {canHost && !avatarApproved ? (
            <div className="flex items-start gap-2.5 rounded-2xl border border-amber-300/30 bg-amber-300/[0.08] px-3.5 py-3 text-xs leading-5 text-amber-100/90">
              <span className="material-symbols-outlined mt-0.5 text-[18px] text-amber-200">person_alert</span>
              <span>
                <span className="block font-semibold text-amber-100">You&apos;re not shown in Hosts</span>
                Our team removed your profile photo. Upload a clear photo of yourself in{" "}
                <Link href="/me/edit" className="font-semibold text-cyan-300 underline">Edit profile</Link> to be listed again.
              </span>
            </div>
          ) : null}

          <section>
            <p className="text-xs font-semibold uppercase tracking-wider text-white/60">Photo of the place (one)</p>
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="hidden"
              onChange={(e) => {
                setPendingPhoto(e.target.files?.[0] ?? null);
                e.currentTarget.value = "";
              }}
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={uploading}
              className="mt-2 block w-full overflow-hidden rounded-2xl border border-dashed border-white/15 bg-white/[0.02]"
            >
              {photo ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={photo} alt="Your hosting place" className="h-52 w-full object-cover" />
              ) : (
                <span className="flex h-40 flex-col items-center justify-center gap-2 text-white/50">
                  <span className="material-symbols-outlined text-[32px]">add_a_photo</span>
                  <span className="text-sm">{uploading ? "Uploading…" : "Add a photo of the couch or room"}</span>
                </span>
              )}
            </button>
            {photo ? (
              <p className="mt-2 text-xs text-white/45">Shows on your host card now. Our team checks new photos and removes anything that breaks the rules.</p>
            ) : null}
            {photo ? (
              <button type="button" onClick={() => fileRef.current?.click()} className="mt-2 text-xs font-semibold text-cyan-300">
                {uploading ? "Uploading…" : "Change photo"}
              </button>
            ) : (
              <p className="mt-2 text-xs text-white/40">Hosts with a photo get far more trust. No people in it, just the space.</p>
            )}
          </section>

          <EventCoverCropDialog
            file={pendingPhoto}
            busy={uploading}
            title="Adjust your place photo"
            subtitle="Drag to frame the couch or room, zoom in if needed, then save."
            showTips={false}
            onClose={() => setPendingPhoto(null)}
            onConfirm={async (prepared) => {
              await uploadPhoto(prepared);
              setPendingPhoto(null);
            }}
          />

          <section>
            <p className="text-xs font-semibold uppercase tracking-wider text-white/60">Where they sleep</p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {SPACES.map((s) => (
                <button key={s.value} type="button" onClick={() => setSpace(s.value)} className={chip(space === s.value)}>
                  <span className="material-symbols-outlined text-[18px]">{s.icon}</span>
                  {s.label}
                </button>
              ))}
            </div>
          </section>

          <section>
            <p className="text-xs font-semibold uppercase tracking-wider text-white/60">Guests at once</p>
            <div className="mt-2 grid grid-cols-4 gap-2">
              {[1, 2, 3, 4].map((n) => (
                <button key={n} type="button" onClick={() => setGuests(n)} className={chip(guests === n)}>
                  {n}
                  {n === 4 ? "+" : ""}
                </button>
              ))}
            </div>
          </section>

          <section>
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold uppercase tracking-wider text-white/60">A few words</p>
              <span className="text-[11px] text-white/35">{note.length}/{NOTE_LIMIT}</span>
            </div>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value.slice(0, NOTE_LIMIT))}
              rows={3}
              placeholder="10 min walk to the studio, no pets, best for festival weekends…"
              className="mt-2 w-full resize-none rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3 text-sm text-white placeholder:text-white/25 outline-none focus:border-cyan-300/35"
            />
          </section>

          {message ? (
            <p className={`text-sm ${message.tone === "ok" ? "text-cyan-200" : "text-rose-300"}`}>{message.text}</p>
          ) : null}

          <div className="flex flex-col gap-3 sm:flex-row">
            <button
              type="button"
              onClick={() => void save()}
              disabled={saving || uploading}
              className="flex-1 rounded-full bg-gradient-to-r from-cyan-300 to-fuchsia-400 px-6 py-3.5 text-sm font-black text-[#052328] disabled:opacity-60"
            >
              {saving ? "Saving…" : "Save"}
            </button>
            <Link
              href="/connections?mode=hosts"
              className="flex-1 rounded-full border border-white/15 px-6 py-3.5 text-center text-sm font-semibold text-white/80"
            >
              See hosts
            </Link>
          </div>
          <p className="text-xs text-white/35">
            To ask someone else for a stay, you need a complete profile. A photo of yourself is optional, but hosts say yes far more often when they can see you.
          </p>
        </div>
      )}
    </main>
  );
}
