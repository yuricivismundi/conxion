"use client";

// Admin: is anyone using ConXion? This week vs last week, plus the newest members.
import Link from "next/link";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";

type Pair = { thisWeek: number | null; lastWeek: number | null };
type Stats = {
  ok: boolean;
  error?: string;
  generatedAt: string;
  members: number | null;
  dancePages: number | null;
  upcomingEvents: number | null;
  eventsListedUntil: string | null;
  week: {
    newMembers: Pair;
    signedIn: Pair;
    messages: Pair;
    eventResponses: Pair;
    connectionRequests: Pair;
    bookingRequests: Pair;
    infoRequests: Pair;
  };
  recentMembers: Array<{ userId: string; name: string; place: string; hasPhoto: boolean; joinedAt: string }>;
};

const WEEK_ROWS: Array<{ key: keyof Stats["week"]; label: string; hint: string }> = [
  { key: "newMembers", label: "New members", hint: "Finished sign-up" },
  { key: "signedIn", label: "Active members", hint: "Opened the app this week" },
  { key: "eventResponses", label: "Going / interested", hint: "Event responses" },
  { key: "messages", label: "Messages sent", hint: "Chat messages" },
  { key: "connectionRequests", label: "Connection requests", hint: "Sent between members" },
  { key: "bookingRequests", label: "Class bookings", hint: "Private class requests" },
  { key: "infoRequests", label: "Info requests", hint: "Questions to teachers" },
];

function fmtDate(value: string | null) {
  if (!value) return "-";
  return new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short" }).format(new Date(value));
}

function Trend({ pair }: { pair: Pair }) {
  if (pair.thisWeek === null || pair.lastWeek === null) return <span className="text-white/30">n/a</span>;
  const diff = pair.thisWeek - pair.lastWeek;
  if (diff === 0) return <span className="text-white/40">same as last week</span>;
  return (
    <span className={diff > 0 ? "text-emerald-300" : "text-rose-300"}>
      {diff > 0 ? "+" : ""}
      {diff} vs last week ({pair.lastWeek})
    </span>
  );
}

export default function AdminStatsPage() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) {
        if (!cancelled) setError("Sign in as an admin to see this page.");
        return;
      }
      const res = await fetch("/api/admin/stats", { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
      const json = (await res.json().catch(() => null)) as Stats | null;
      if (cancelled) return;
      if (!res.ok || !json?.ok) setError(json?.error ?? "Could not load stats.");
      else setStats(json);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <main className="mx-auto w-full max-w-4xl px-4 py-8 text-white">
      {/* The page has no app menu; this is the way back (a dead end in the iPhone app before). */}
      <Link href="/admin" className="mb-4 inline-flex items-center gap-1 text-sm font-semibold text-cyan-300 hover:text-cyan-100">
        <span className="material-symbols-outlined text-[18px]">arrow_back</span>
        Admin
      </Link>
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-black tracking-tight">This week on ConXion</h1>
        <div className="flex gap-4">
          <Link href="/admin/hosting" className="text-sm font-semibold text-cyan-300 hover:text-cyan-200">
            Hosting photos
          </Link>
          <Link href="/admin/events/import" className="text-sm font-semibold text-cyan-300 hover:text-cyan-200">
            Import events
          </Link>
        </div>
      </div>
      <p className="mt-1 text-sm text-white/50">Last 7 days compared with the 7 days before. Page views are in Vercel → Analytics.</p>

      {error ? <p className="mt-6 rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-100">{error}</p> : null}
      {!stats && !error ? <p className="mt-6 text-sm text-white/50">Loading…</p> : null}

      {stats ? (
        <>
          <section className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              { label: "Members", value: stats.members },
              { label: "Live Dance Pages", value: stats.dancePages },
              { label: "Upcoming events", value: stats.upcomingEvents },
              { label: "Events listed until", value: fmtDate(stats.eventsListedUntil) },
            ].map((tile) => (
              <div key={tile.label} className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
                <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-white/45">{tile.label}</p>
                <p className="mt-1 text-2xl font-black">{tile.value ?? "-"}</p>
              </div>
            ))}
          </section>

          <section className="mt-6 overflow-hidden rounded-2xl border border-white/10">
            {WEEK_ROWS.map((row) => {
              const pair = stats.week[row.key];
              return (
                <div key={row.key} className="flex items-center justify-between gap-3 border-b border-white/5 px-4 py-3 last:border-b-0">
                  <div className="min-w-0">
                    <p className="text-[15px] font-semibold">{row.label}</p>
                    <p className="text-xs text-white/40">{row.hint}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-xl font-black tabular-nums">{pair.thisWeek ?? "-"}</p>
                    <p className="text-xs">
                      <Trend pair={pair} />
                    </p>
                  </div>
                </div>
              );
            })}
          </section>

          <section className="mt-8">
            <h2 className="text-lg font-bold">Newest members</h2>
            <p className="text-xs text-white/40">Say hi: a personal message in their first days matters most.</p>
            <div className="mt-3 overflow-hidden rounded-2xl border border-white/10">
              {stats.recentMembers.map((m) => (
                <Link
                  key={m.userId}
                  href={`/profile/${m.userId}`}
                  className="flex items-center justify-between gap-3 border-b border-white/5 px-4 py-2.5 last:border-b-0 hover:bg-white/[0.03]"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold">{m.name || "Member"}</p>
                    <p className="truncate text-xs text-white/40">
                      {m.place || "No city"} · {m.hasPhoto ? "has photo" : "no photo"}
                    </p>
                  </div>
                  <span className="shrink-0 text-xs text-white/40">{fmtDate(m.joinedAt)}</span>
                </Link>
              ))}
            </div>
          </section>
        </>
      ) : null}
    </main>
  );
}
