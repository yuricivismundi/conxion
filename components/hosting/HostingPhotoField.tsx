"use client";

import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase/client";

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

/**
 * One photo of the hosting place. Uploads and saves straight away (no separate Save),
 * then waits for a quick admin review before it shows on the host card.
 */
export default function HostingPhotoField() {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const { data } = await supabase.auth.getSession();
      const session = data.session;
      if (!session || cancelled) return;
      setUserId(session.user.id);
      setToken(session.access_token);
      const { data: row } = await supabase
        .from("profiles")
        .select("hosting_photo_url,hosting_photo_status")
        .eq("user_id", session.user.id)
        .maybeSingle();
      if (cancelled || !row) return;
      const record = row as { hosting_photo_url?: string | null; hosting_photo_status?: string | null };
      setPhoto(record.hosting_photo_url ?? null);
      setStatus(record.hosting_photo_status ?? null);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function upload(file: File | null) {
    if (!file || !token || !userId) return;
    setUploading(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("file", await shrink(file));
      form.append("prefix", "hosting-photo");
      const res = await fetch("/api/uploads/cover", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form });
      const json = (await res.json().catch(() => null)) as { ok?: boolean; url?: string; error?: string } | null;
      if (!json?.ok || !json.url) throw new Error(json?.error ?? "Photo upload failed.");
      const { error: saveError } = await supabase
        .from("profiles")
        .update({ hosting_photo_url: json.url } as never)
        .eq("user_id", userId);
      if (saveError) throw new Error(saveError.message);
      setPhoto(json.url);
      setStatus("pending");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Photo upload failed.");
    } finally {
      setUploading(false);
    }
  }

  const statusLabel =
    status === "approved" ? "Approved · shows on your host card" : status === "rejected" ? "Not approved · try another photo" : "In review · shows after a quick check";
  const statusTone = status === "approved" ? "text-emerald-300" : status === "rejected" ? "text-rose-300" : "text-amber-200/90";

  return (
    <div>
      <p className="text-sm font-semibold text-white">Photo of the place</p>
      <p className="mt-0.5 text-xs text-slate-400">One photo of the couch or room. No people, just the space.</p>
      <input
        ref={fileRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={(e) => {
          void upload(e.target.files?.[0] ?? null);
          e.currentTarget.value = "";
        }}
      />
      <button
        type="button"
        onClick={() => fileRef.current?.click()}
        disabled={uploading || !userId}
        className="mt-3 block w-full overflow-hidden rounded-2xl border border-dashed border-white/15 bg-white/[0.02] disabled:opacity-60"
      >
        {photo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={photo} alt="Your hosting place" className="h-48 w-full object-cover" />
        ) : (
          <span className="flex h-36 flex-col items-center justify-center gap-2 text-white/50">
            <span className="material-symbols-outlined text-[30px]">add_a_photo</span>
            <span className="text-sm">{uploading ? "Uploading…" : "Add a photo"}</span>
          </span>
        )}
      </button>
      {photo ? (
        <div className="mt-2 flex items-center justify-between gap-3">
          <p className={`text-xs font-semibold ${statusTone}`}>{statusLabel}</p>
          <button type="button" onClick={() => fileRef.current?.click()} disabled={uploading} className="shrink-0 text-xs font-semibold text-cyan-300">
            {uploading ? "Uploading…" : "Change"}
          </button>
        </div>
      ) : null}
      {error ? <p className="mt-2 text-xs text-rose-300">{error}</p> : null}
    </div>
  );
}
