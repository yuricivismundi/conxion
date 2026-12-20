"use client";

// Admin: paste curated events (JSON array or tab-separated sheet rows), preview, import.

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import Nav from "@/components/Nav";
import { parseImportText, IMPORT_DEFAULTS } from "@/lib/events/bulk-import";
import { flyerToCover, type FlyerCoverInfo } from "@/lib/events/flyer-cover";
import { supabase } from "@/lib/supabase/client";

type Result = { index: number; title: string; status: "created" | "duplicate" | "updated" | "invalid" | "error"; eventId?: string; error?: string };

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
    "link": "https://t.me/channel/123",
    "image": "photos/photo_12@27-11-2026_10-00-00.jpg",
    "organizer": "Studio name"
  }
]`;

function baseName(path: string) {
  return path.split(/[\\/]/).pop()?.trim().toLowerCase() ?? "";
}

function coverInfo(row: NonNullable<ReturnType<typeof parseImportText>["rows"][number]["row"]>): FlyerCoverInfo {
  const tz = IMPORT_DEFAULTS.timeZone;
  const day = new Date(row.startsAt).toLocaleDateString("en-GB", { timeZone: tz, weekday: "short", day: "numeric", month: "short" }).replace(",", "");
  const time = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit" });
  const cap = (v: string) => v.charAt(0).toUpperCase() + v.slice(1);
  return {
    title: row.title,
    organizer: row.organizerName,
    when: `${day} · ${time(row.startsAt)}–${time(row.endsAt)}`,
    where: [row.venueName, row.city].filter(Boolean).join(" · "),
    styles: row.styles.map(cap).join(" · "),
  };
}

function fmt(iso: string, timeZone: string = IMPORT_DEFAULTS.timeZone) {
  return new Date(iso).toLocaleString("en-GB", {
    timeZone,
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
  const [repeatInfo, setRepeatInfo] = useState<{ series: number; dates: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [photos, setPhotos] = useState<File[]>([]);
  const [progress, setProgress] = useState<string | null>(null);
  const [collectCity, setCollectCity] = useState("tallinn");
  const [collecting, setCollecting] = useState(false);
  const [collectInfo, setCollectInfo] = useState<string | null>(null);
  const [collectReports, setCollectReports] = useState<Array<{ url: string; ok: boolean; found: number; error?: string }>>([]);
  const [collectUrl, setCollectUrl] = useState("");
  const [chatFile, setChatFile] = useState<{ name: string; text: string } | null>(null);

  async function runCollect() {
    setCollecting(true);
    setCollectInfo(null);
    setCollectReports([]);
    setError(null);
    try {
      const session = await supabase.auth.getSession();
      const res = await fetch("/api/admin/events/collect", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${session.data.session?.access_token ?? ""}` },
        body: JSON.stringify({
          city: collectCity,
          ...(collectUrl.trim() ? { url: collectUrl.trim() } : {}),
          ...(chatFile ? { chatText: chatFile.text, chatLabel: chatFile.name } : {}),
        }),
      });
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        city?: string;
        rows?: unknown[];
        alreadyOnConxion?: number;
        flyerUpdates?: number;
        reports?: Array<{ url: string; ok: boolean; found: number; error?: string }>;
        estimatedCostUsd?: number;
      } | null;
      if (!json?.ok) throw new Error(json?.error ?? `Collector failed (${res.status}).`);
      setCollectReports(json.reports ?? []);
      setText(JSON.stringify(json.rows ?? [], null, 2));
      setResults(null);
      setCollectInfo(
        `${json.city}: ${(json.rows?.length ?? 0) - (json.flyerUpdates ?? 0)} new events to review${json.flyerUpdates ? `, ${json.flyerUpdates} flyers for events already on ConXion` : ""}, ${json.alreadyOnConxion ?? 0} already on ConXion. Cost about $${json.estimatedCostUsd ?? 0}. Check each row below, delete what's wrong, then import.`
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Collector failed.");
    } finally {
      setCollecting(false);
    }
  }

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
  const photoByName = useMemo(() => {
    const map = new Map<string, File>();
    for (const f of photos) map.set(f.name.toLowerCase(), f);
    return map;
  }, [photos]);
  const imageState = (image: string | undefined) => {
    const v = (image ?? "").trim();
    if (!v) return "none" as const;
    if (/^https?:\/\//i.test(v)) return "url" as const;
    return photoByName.has(baseName(v)) ? ("file" as const) : ("missing" as const);
  };

  async function runImport() {
    if (valid.length === 0) return;
    setBusy(true);
    setError(null);
    setResults(null);
    try {
      const session = await supabase.auth.getSession();
      const token = session.data.session?.access_token ?? "";
      const payload = [];
      let n = 0;
      for (const r of valid) {
        n += 1;
        const source = { ...r.source };
        let file = imageState(source.image) === "file" ? photoByName.get(baseName(source.image ?? "")) : undefined;
        if (!file && imageState(source.image) === "url") {
          // A flyer found on the web: download our own copy (never hotlink), then make the cover from it.
          setProgress(`Getting flyer ${n}/${valid.length}…`);
          try {
            const img = await fetch(`/api/admin/events/image?url=${encodeURIComponent(source.image ?? "")}`, {
              headers: { Authorization: `Bearer ${token}` },
            });
            if (img.ok) {
              const blob = await img.blob();
              file = new File([blob], "flyer", { type: blob.type || "image/jpeg" });
            }
          } catch {
            /* fall back to the generated cover */
          }
          delete source.image;
        }
        if (file) {
          setProgress(`Uploading flyer ${n}/${valid.length}…`);
          try {
            const blob = await flyerToCover(file, coverInfo(r.row!));
            const form = new FormData();
            form.append("file", new File([blob], "cover.jpg", { type: "image/jpeg" }));
            form.append("prefix", "event-cover");
            const up = await fetch("/api/uploads/cover", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form });
            const upJson = (await up.json().catch(() => null)) as { ok?: boolean; url?: string } | null;
            if (up.ok && upJson?.ok && upJson.url) source.cover_url = upJson.url;
          } catch {
            /* import without a flyer rather than fail the event */
          }
        }
        payload.push(source);
      }
      setProgress("Creating events…");
      const res = await fetch("/api/admin/events/import", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ events: payload }),
      });
      const json = (await res.json().catch(() => null)) as
        | { ok?: boolean; error?: string; results?: Result[]; repeating?: number; repeatDatesAdded?: number }
        | null;
      if (!res.ok || !json?.ok) throw new Error(json?.error ?? "Import failed.");
      setResults(json.results ?? []);
      setRepeatInfo(json.repeating ? { series: json.repeating, dates: json.repeatDatesAdded ?? 0 } : null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Import failed.");
    } finally {
      setBusy(false);
      setProgress(null);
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
          description, link, image, organizer). Times are each city&apos;s local time (from the country). City defaults to {IMPORT_DEFAULTS.city}. Duplicates (same title and
          start) are skipped. Each event gets a note with the source link and &quot;Organizer? Message us to manage or remove&quot;.
        </p>

        <section className="mt-5 rounded-2xl border border-cyan-300/25 bg-cyan-300/[0.04] p-4">
          <p className="text-sm font-bold text-white">Collect from the web</p>
          <p className="mt-1 text-xs text-white/55">
            Reads public dance listings for the city (salsavida, goandance), pulls out socials, parties, festivals and workshops, and drops
            duplicates. Nothing is published until you import. Takes up to a minute.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <select
              value={collectCity}
              onChange={(e) => setCollectCity(e.target.value)}
              className="rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white"
            >
              {["tallinn", "riga", "vilnius", "helsinki", "stockholm", "madrid", "barcelona", "valencia"].map((c) => (
                <option key={c} value={c}>
                  {c[0].toUpperCase() + c.slice(1)}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => void runCollect()}
              disabled={collecting}
              className="rounded-xl bg-gradient-to-r from-cyan-400 to-fuchsia-500 px-4 py-2 text-sm font-bold text-black disabled:opacity-50"
            >
              {collecting ? "Collecting…" : "Collect events"}
            </button>
          </div>
          <details className="mt-3">
            <summary className="cursor-pointer text-xs font-semibold text-white/70">
              Other sources: a Telegram channel, a studio page or a WhatsApp/Telegram chat export
            </summary>
            <div className="mt-2 space-y-2">
              <input
                value={collectUrl}
                onChange={(e) => setCollectUrl(e.target.value)}
                placeholder="https://t.me/salsa_helsinki or any public events page"
                className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white placeholder:text-white/30"
              />
              <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-dashed border-white/15 px-3 py-2 text-xs text-white/60 hover:border-white/30">
                <span className="material-symbols-outlined text-[18px] text-cyan-300">chat</span>
                {chatFile ? `${chatFile.name} (${Math.round(chatFile.text.length / 1000)}k characters)` : "Chat export (.txt): WhatsApp → group → Export chat → Without media"}
                <input
                  type="file"
                  accept=".txt,text/plain"
                  className="hidden"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    e.currentTarget.value = "";
                    if (!f) return;
                    setChatFile({ name: f.name, text: await f.text() });
                  }}
                />
              </label>
              {collectUrl.trim() || chatFile ? (
                <p className="text-xs text-white/45">
                  Only this link/chat is read (not the built-in sources).{" "}
                  <button type="button" className="underline" onClick={() => { setCollectUrl(""); setChatFile(null); }}>
                    Clear
                  </button>
                </p>
              ) : null}
            </div>
          </details>
          {collectInfo ? <p className="mt-3 text-sm text-cyan-200">{collectInfo}</p> : null}
          {collectReports.length > 0 ? (
            <ul className="mt-2 space-y-1 text-xs text-white/50">
              {collectReports.map((r) => (
                <li key={r.url} className="break-all">
                  {r.ok ? "✓" : "✗"} {r.url} · {r.ok ? `${r.found} events` : r.error}
                </li>
              ))}
            </ul>
          ) : null}
        </section>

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

        <label className="mt-4 flex cursor-pointer items-center gap-3 rounded-xl border border-dashed border-white/15 p-4 text-sm hover:border-white/30">
          <span className="material-symbols-outlined text-[22px] text-cyan-300">image</span>
          <span>
            <span className="font-bold text-white">Add flyers</span>{" "}
            <span className="text-white/60">
              Select the images from the Telegram export&apos;s <code>photos</code> folder. They&apos;re matched to events by filename and turned
              into wide covers automatically.
            </span>
            {photos.length > 0 ? <span className="ml-2 text-emerald-300">{photos.length} selected</span> : null}
          </span>
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            className="hidden"
            onChange={(e) => {
              setPhotos(Array.from(e.target.files ?? []));
              setResults(null);
            }}
          />
        </label>

        {parsed.rows.length > 0 ? (
          <div className="mt-6">
            {/* Phones: one card per event (no sideways-scrolling table that traps the page scroll) */}
            <div className="space-y-2 md:hidden">
              {parsed.rows.map((r) => {
                const result = results?.find((x) => x.index === r.index);
                return (
                  <div key={r.index} className="rounded-xl border border-white/10 bg-white/[0.02] p-3 text-sm">
                    <div className="flex items-start justify-between gap-3">
                      <p className="font-semibold text-white">
                        <span className="mr-1.5 text-white/40">{r.index + 1}.</span>
                        {r.row?.title ?? String(r.source?.title ?? "—")}
                      </p>
                      <span className="shrink-0 text-xs">{result ? (
                            (result.status === "created" || result.status === "updated") && result.eventId ? (
                              <>
                                <Link href={`/events/${result.eventId}`} className="text-emerald-300 underline">
                                  {result.status === "updated" ? "flyer added" : "created"}
                                </Link>
                                {result.error ? <span className="block text-xs text-amber-300">{result.error}</span> : null}
                              </>
                            ) : (
                              <span className={result.status === "duplicate" ? "text-amber-300" : "text-rose-300"}>
                                {result.status}
                                {result.error ? `: ${result.error}` : ""}
                              </span>
                            )
                          ) : r.errors.length > 0 ? (
                            <span className="text-rose-300">{r.errors.join(", ")}</span>
                          ) : (
                            <span className="text-white/50">{r.source?.update_id ? "add flyer to existing" : "ready"}</span>
                          )}</span>
                    </div>
                    {r.row ? (
                      <>
                        <p className="mt-1 text-xs text-white/70">
                          {fmt(r.row.startsAt, r.row.timeZone)} → {fmt(r.row.endsAt, r.row.timeZone)}
                        </p>
                        <p className="text-xs text-white/60">
                          {r.row.venueName}, {r.row.city}
                        </p>
                        <p className="text-xs text-white/50">
                          {r.row.eventType}
                          {r.row.styles.length ? ` · ${r.row.styles.join(", ")}` : ""} ·{" "}
                          <span className={r.row.organizerName ? "" : "text-amber-300"}>
                            {r.row.organizerName ? `by ${r.row.organizerName}` : "no organizer"}
                          </span>
                        </p>
                        <p className="text-xs">{(() => {
                            const state = imageState(r.source?.image);
                            if (state === "file") return <span className="text-emerald-300">✓ file</span>;
                            if (state === "url") return <span className="text-emerald-300">✓ link</span>;
                            if (state === "missing") return <span className="text-amber-300">not selected</span>;
                            return <span className="text-white/40">default photo</span>;
                          })()}</p>
                      </>
                    ) : null}
                  </div>
                );
              })}
            </div>
            <div className="hidden overflow-x-auto rounded-xl border border-white/10 md:block">
              <table className="w-full text-left text-sm">
                <thead className="bg-white/[0.04] text-xs uppercase tracking-wider text-white/50">
                  <tr>
                    <th className="px-3 py-2">#</th>
                    <th className="px-3 py-2">Event</th>
                    <th className="px-3 py-2">When (local time)</th>
                    <th className="px-3 py-2">Where</th>
                    <th className="px-3 py-2">Type / styles</th>
                    <th className="px-3 py-2">Flyer</th>
                    <th className="px-3 py-2">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {parsed.rows.map((r) => {
                    const result = results?.find((x) => x.index === r.index);
                    return (
                      <tr key={r.index} className="border-t border-white/5 align-top">
                        <td className="px-3 py-2 text-white/40">{r.index + 1}</td>
                        <td className="px-3 py-2 font-semibold text-white">
                          {r.row?.title ?? String(r.source?.title ?? "—")}
                          {r.row ? (
                            <span className={`block text-xs font-normal ${r.row.organizerName ? "text-white/50" : "text-amber-300"}`}>
                              {r.row.organizerName ? `by ${r.row.organizerName}` : "no organizer"}
                            </span>
                          ) : null}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">{r.row ? `${fmt(r.row.startsAt, r.row.timeZone)} → ${fmt(r.row.endsAt, r.row.timeZone)}` : "—"}</td>
                        <td className="px-3 py-2">{r.row ? `${r.row.venueName}, ${r.row.city}` : "—"}</td>
                        <td className="px-3 py-2">{r.row ? `${r.row.eventType}${r.row.styles.length ? ` · ${r.row.styles.join(", ")}` : ""}` : "—"}</td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          {(() => {
                            const state = imageState(r.source?.image);
                            if (state === "file") return <span className="text-emerald-300">✓ file</span>;
                            if (state === "url") return <span className="text-emerald-300">✓ link</span>;
                            if (state === "missing") return <span className="text-amber-300">not selected</span>;
                            return <span className="text-white/40">default photo</span>;
                          })()}
                        </td>
                        <td className="px-3 py-2">
                          {result ? (
                            (result.status === "created" || result.status === "updated") && result.eventId ? (
                              <>
                                <Link href={`/events/${result.eventId}`} className="text-emerald-300 underline">
                                  {result.status === "updated" ? "flyer added" : "created"}
                                </Link>
                                {result.error ? <span className="block text-xs text-amber-300">{result.error}</span> : null}
                              </>
                            ) : (
                              <span className={result.status === "duplicate" ? "text-amber-300" : "text-rose-300"}>
                                {result.status}
                                {result.error ? `: ${result.error}` : ""}
                              </span>
                            )
                          ) : r.errors.length > 0 ? (
                            <span className="text-rose-300">{r.errors.join(", ")}</span>
                          ) : (
                            <span className="text-white/50">{r.source?.update_id ? "add flyer to existing" : "ready"}</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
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
            {busy ? progress ?? "Importing…" : `Import ${valid.length} event${valid.length === 1 ? "" : "s"}`}
          </button>
          {results ? (
            <span className="text-sm text-white/60">
              {results.filter((r) => r.status === "created").length} created · {results.filter((r) => r.status === "duplicate").length} duplicates ·{" "}
              {results.filter((r) => r.status === "invalid" || r.status === "error").length} failed
              {repeatInfo ? ` · ${repeatInfo.series} repeating (${repeatInfo.dates} upcoming dates added)` : ""}
            </span>
          ) : null}
        </div>
      </main>
    </div>
  );
}
