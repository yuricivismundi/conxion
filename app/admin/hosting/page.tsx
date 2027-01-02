"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { useConfirm } from "@/components/useConfirm";

type Item = {
  user_id: string;
  display_name: string | null;
  username: string | null;
  city: string | null;
  country: string | null;
  hosting_photo_url: string | null;
  hosting_notes: string | null;
};

export default function AdminHostingPhotosPage() {
  const { confirm, confirmDialog } = useConfirm();
  const [items, setItems] = useState<Item[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const token = useCallback(async () => (await supabase.auth.getSession()).data.session?.access_token ?? null, []);

  const load = useCallback(async () => {
    const t = await token();
    if (!t) return setError("Sign in as an admin to see this page.");
    const res = await fetch("/api/admin/hosting-photos", { headers: { Authorization: `Bearer ${t}` }, cache: "no-store" });
    const json = (await res.json().catch(() => null)) as { ok?: boolean; items?: Item[]; error?: string } | null;
    if (!json?.ok) setError(json?.error === "Not authorized." ? "This page is for ConXion admins." : json?.error ?? "Could not load.");
    else setItems(json.items ?? []);
  }, [token]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function act(userId: string, action: "approve" | "reject" | "delist") {
    const t = await token();
    if (!t) return;
    setBusy(userId);
    const res = await fetch("/api/admin/hosting-photos", {
      method: "POST",
      headers: { Authorization: `Bearer ${t}`, "content-type": "application/json" },
      body: JSON.stringify({ userId, action }),
    });
    setBusy(null);
    if (res.ok) setItems((prev) => (prev ?? []).filter((i) => i.user_id !== userId));
    else setError("Could not save.");
  }

  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-8 text-white">
      {/* The page has no app menu; this is the way back (a dead end in the iPhone app before). */}
      <Link href="/admin" className="mb-4 inline-flex items-center gap-1 text-sm font-semibold text-cyan-300 hover:text-cyan-100">
        <span className="material-symbols-outlined text-[18px]">arrow_back</span>
        Admin
      </Link>
      <h1 className="text-2xl font-black">Hosting photos to review</h1>
      <p className="mt-1 text-sm text-white/50">New photos are already live on the host card. Keep: mark as checked. Remove photo: they stay listed without it. Remove from hosts: photo removed and hosting turned off.</p>
      {error ? <p className="mt-4 text-sm text-rose-300">{error}</p> : null}
      {items && items.length === 0 ? <p className="mt-8 text-white/50">Nothing to review.</p> : null}
      <div className="mt-6 space-y-4">
        {(items ?? []).map((item) => (
          <div key={item.user_id} className="overflow-hidden rounded-2xl border border-white/10 bg-white/[0.03]">
            {item.hosting_photo_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={item.hosting_photo_url} alt="" className="max-h-80 w-full object-cover" />
            ) : null}
            <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <Link href={`/profile/${item.user_id}`} className="font-bold hover:underline">
                  {item.display_name || item.username || "Member"}
                </Link>
                <p className="text-xs text-white/50">{[item.city, item.country].filter(Boolean).join(", ")}</p>
                {item.hosting_notes ? <p className="mt-1 text-sm text-white/70">{item.hosting_notes}</p> : null}
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy === item.user_id}
                  onClick={() => void act(item.user_id, "approve")}
                  className="rounded-full bg-cyan-400 px-4 py-2 text-sm font-bold text-black disabled:opacity-50"
                >
                  Keep
                </button>
                <button
                  type="button"
                  disabled={busy === item.user_id}
                  onClick={() => void act(item.user_id, "reject")}
                  className="rounded-full border border-rose-400/40 px-4 py-2 text-sm font-semibold text-rose-200 disabled:opacity-50"
                >
                  Remove photo
                </button>
                <button
                  type="button"
                  disabled={busy === item.user_id}
                  onClick={() => {
                    void confirm({ title: "Remove the photo and take this person out of Hosts?", confirmLabel: "Remove" }).then((ok) => { if (ok) void act(item.user_id, "delist"); });
                  }}
                  className="rounded-full bg-rose-500/80 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                >
                  Remove from hosts
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>
      {confirmDialog}
    </main>
  );
}
