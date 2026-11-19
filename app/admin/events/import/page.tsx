"use client";

// Admin: paste curated events (JSON array or tab-separated sheet rows), preview, import.

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import Nav from "@/components/Nav";
import { parseImportText, IMPORT_DEFAULTS } from "@/lib/events/bulk-import";
import { supabase } from "@/lib/supabase/client";

type Result = { index: number; title: string; status: "created" | "duplicate" | "invalid" | "error"; eventId?: string; error?: string };

const EXAMPLE = `[
  {
    "title": "Friday Bachata Social",
    "date": "2026-11-27",
    "start": "21:00",
    "end": "01:00",
    "venue": "Studio name",
    "address": "Street 1, Tallinn",
    "type": "Social",
    "styles": "bachata, salsa",
    "description": "Two rooms, DJ X. Entry 10 EUR.",
    "link": "https://t.me/channel/123"
  }
]`;

function fmt(iso: string) {
  return new Date(iso).toLocaleString("en-GB", {
    timeZone: IMPORT_DEFAULTS.timeZone,
    weekday: "short",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function AdminEventImportPage() {
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<Result[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data } = await supabase.auth.getUser();
      const uid = data.user?.id;
      if (!uid) {
        if (!cancelled) setIsAdmin(false);
        return;
      }
      const res = await supabase.from("admins").select("user_id").eq("user_id", uid).maybeSingle();
      if (!cancelled) setIsAdmin(Boolean(res.data));
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const parsed = useMemo(() => parseImportText(text), [text]);
  const valid = parsed.rows.filter((r) => r.row);

  async function runImport() {
    if (valid.length === 0) return;
    setBusy(true);
    setError(null);
    setResults(null);
    try {
      const session = await supabase.auth.getSession();
      const token = session.data.session?.access_token ?? "";
      const res = await fetch("/api/admin/events/import", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ events: valid.map((r) => r.source) }),
      });
      const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; results?: Result[] } | null;
      if (!res.ok || !json?.ok) throw new Error(json?.error ?? "Import failed.");
      setResults(json.results ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Import failed.");
    } finally {
      setBusy(false);
    }
  }

  if (isAdmin === false) {
    return (
      <div className="min-h-screen bg-[#0A0A0A] p-10 text-white">
        <p>Admins only.</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0A0A0A] text-[#E0E0E0]">
      <Nav />
      <main className="mx-auto max-w-5xl px-4 pb-24 pt-8">
        <h1 className="text-2xl font-black text-white">Import events</h1>
        <p className="mt-2 text-sm text-white/60">
          Paste a JSON array or tab-separated rows with a header (title, date, start, end, venue, address, city, country, type, styles,
          description, link). Times are {IMPORT_DEFAULTS.timeZone}. City defaults to {IMPORT_DEFAULTS.city}. Duplicates (same title and
          start) are skipped. Each event gets a note with the source link and &quot;Organizer? Message us to manage or remove&quot;.
        </p>

        <textarea
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setResults(null);
          }}
          placeholder={EXAMPLE}
          rows={12}
          spellCheck={false}
          className="mt-5 w-full rounded-xl border border-white/10 bg-[#121212] p-4 font-mono text-xs text-white/90 outline-none focus:border-[#00F5FF]/60"
        />
        {parsed.error ? <p className="mt-2 text-sm text-rose-300">{parsed.error}</p> : null}

        {parsed.rows.length > 0 ? (
          <div className="mt-6 overflow-x-auto rounded-xl border border-white/10">
            <table className="w-full text-left text-sm">
              <thead className="bg-white/[0.04] text-xs uppercase tracking-wider text-white/50">
                <tr>
                  <th className="px-3 py-2">#</th>
                  <th className="px-3 py-2">Event</th>
                  <th className="px-3 py-2">When (Tallinn)</th>
                  <th className="px-3 py-2">Where</th>
                  <th className="px-3 py-2">Type / styles</th>
                  <th className="px-3 py-2">Status</th>
                </tr>
              </thead>
              <tbody>
                {parsed.rows.map((r) => {
                  const result = results?.find((x) => x.index === r.index);
                  return (
                    <tr key={r.index} className="border-t border-white/5 align-top">
                      <td className="px-3 py-2 text-white/40">{r.index + 1}</td>
                      <td className="px-3 py-2 font-semibold text-white">{r.row?.title ?? String(r.source?.title ?? "—")}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{r.row ? `${fmt(r.row.startsAt)} → ${fmt(r.row.endsAt)}` : "—"}</td>
                      <td className="px-3 py-2">{r.row ? `${r.row.venueName}, ${r.row.city}` : "—"}</td>
                      <td className="px-3 py-2">{r.row ? `${r.row.eventType}${r.row.styles.length ? ` · ${r.row.styles.join(", ")}` : ""}` : "—"}</td>
                      <td className="px-3 py-2">
                        {result ? (
                          result.status === "created" && result.eventId ? (
                            <Link href={`/events/${result.eventId}`} className="text-emerald-300 underline">
                              created
                            </Link>
                          ) : (
                            <span className={result.status === "duplicate" ? "text-amber-300" : "text-rose-300"}>
                              {result.status}
                              {result.error ? `: ${result.error}` : ""}
                            </span>
                          )
                        ) : r.errors.length > 0 ? (
                          <span className="text-rose-300">{r.errors.join(", ")}</span>
                        ) : (
                          <span className="text-white/50">ready</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}

        {error ? <p className="mt-4 text-sm text-rose-300">{error}</p> : null}

        <div className="mt-6 flex items-center gap-4">
          <button
            type="button"
            disabled={busy || valid.length === 0 || isAdmin !== true}
            onClick={() => void runImport()}
            className="rounded-full px-6 py-3 text-sm font-black text-[#0A0A0A] disabled:cursor-not-allowed disabled:opacity-40"
            style={{ backgroundImage: "linear-gradient(90deg, #00F5FF 0%, #FF00FF 100%)" }}
          >
            {busy ? "Importing…" : `Import ${valid.length} event${valid.length === 1 ? "" : "s"}`}
          </button>
          {results ? (
            <span className="text-sm text-white/60">
              {results.filter((r) => r.status === "created").length} created · {results.filter((r) => r.status === "duplicate").length} duplicates ·{" "}
              {results.filter((r) => r.status === "invalid" || r.status === "error").length} failed
            </span>
          ) : null}
        </div>
      </main>
    </div>
  );
}
