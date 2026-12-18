"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";

/** Mon-first order; key = JS getDay (0 = Sunday). */
export const WEEKLY_DAYS = [
  { key: 1, short: "Mon" },
  { key: 2, short: "Tue" },
  { key: 3, short: "Wed" },
  { key: 4, short: "Thu" },
  { key: 5, short: "Fri" },
  { key: 6, short: "Sat" },
  { key: 0, short: "Sun" },
] as const;

export const HALF_HOURS = Array.from({ length: 36 }, (_, i) => {
  const minutes = 6 * 60 + i * 30; // 06:00 … 23:30
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
});

type DayHours = { on: boolean; start: string; end: string };
type HoursState = Record<number, DayHours>;

function emptyState(): HoursState {
  const state: HoursState = {};
  for (const d of WEEKLY_DAYS) state[d.key] = { on: false, start: "18:00", end: "20:00" };
  return state;
}

/** Save weekly hours and (re)generate the next 8 weeks of open slots. Returns how many slots were added. */
export async function saveWeeklyHours(teacherUserId: string, hours: Array<{ weekday: number; start: string; end: string }>) {
  const keep = hours.map((h) => h.weekday);
  const del = supabase.from("teacher_weekly_hours").delete().eq("teacher_id", teacherUserId);
  const { error: deleteError } = keep.length > 0 ? await del.not("weekday", "in", `(${keep.join(",")})`) : await del;
  if (deleteError) throw new Error(deleteError.message);
  if (hours.length > 0) {
    const { error: upsertError } = await supabase.from("teacher_weekly_hours").upsert(
      hours.map((h) => ({
        teacher_id: teacherUserId,
        weekday: h.weekday,
        start_time: h.start,
        end_time: h.end,
        updated_at: new Date().toISOString(),
      })),
      { onConflict: "teacher_id,weekday" }
    );
    if (upsertError) throw new Error(upsertError.message);
  }
  const { data, error: rpcError } = await supabase.rpc("cx_apply_teacher_weekly_hours" as never, {
    p_teacher_id: teacherUserId,
    p_weeks_ahead: 8,
    p_prune: true,
  } as never);
  if (rpcError) throw new Error(rpcError.message);
  return Number(data ?? 0);
}

export default function WeeklyHoursEditor({ teacherUserId, onSaved }: { teacherUserId: string; onSaved?: () => void }) {
  const [hours, setHours] = useState<HoursState>(emptyState);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const { data } = await supabase
        .from("teacher_weekly_hours")
        .select("weekday,start_time,end_time")
        .eq("teacher_id", teacherUserId);
      if (cancelled) return;
      const next = emptyState();
      for (const row of (data ?? []) as Array<{ weekday: number; start_time: string; end_time: string }>) {
        next[row.weekday] = { on: true, start: row.start_time.slice(0, 5), end: row.end_time.slice(0, 5) };
      }
      setHours(next);
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [teacherUserId]);

  function update(day: number, patch: Partial<DayHours>) {
    setMessage(null);
    setHours((prev) => {
      const current = prev[day];
      const next = { ...current, ...patch };
      if (patch.on && !current.on) {
        // Turning a day on copies the hours of the last day that's on, so a typical week is 2 taps.
        const template = WEEKLY_DAYS.map((d) => prev[d.key]).filter((h) => h.on).pop();
        if (template) {
          next.start = template.start;
          next.end = template.end;
        }
      }
      if (next.end <= next.start) {
        const idx = HALF_HOURS.indexOf(next.start);
        next.end = HALF_HOURS[Math.min(idx + 2, HALF_HOURS.length - 1)] ?? next.end;
      }
      return { ...prev, [day]: next };
    });
  }

  async function save() {
    setSaving(true);
    setMessage(null);
    try {
      const list = WEEKLY_DAYS.filter((d) => hours[d.key].on).map((d) => ({
        weekday: d.key,
        start: hours[d.key].start,
        end: hours[d.key].end,
      }));
      await saveWeeklyHours(teacherUserId, list);
      setMessage({
        tone: "ok",
        text:
          list.length > 0
            ? "Saved. Students can book these times, always 8 weeks ahead."
            : "Saved. No weekly hours: students can still ask you for a class.",
      });
      onSaved?.();
    } catch (e) {
      setMessage({ tone: "error", text: e instanceof Error ? e.message : "Could not save your hours." });
    } finally {
      setSaving(false);
    }
  }

  const selectClass =
    "min-w-0 flex-1 appearance-none rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white outline-none focus:border-[#5DD8D8]/40 disabled:opacity-30";

  return (
    <div className="min-w-0">
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">When can students book you?</p>
      <p className="mt-1 text-sm text-white/55">Tap your days, set the hours once. It repeats every week.</p>
      <div className="mt-4 space-y-2">
        {WEEKLY_DAYS.map((d) => {
          const h = hours[d.key];
          return (
            <div key={d.key} className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => update(d.key, { on: !h.on })}
                disabled={loading}
                aria-pressed={h.on}
                className={[
                  "w-14 shrink-0 rounded-xl border py-2 text-sm font-bold transition",
                  h.on
                    ? "border-[#5DD8D8]/50 bg-[#5DD8D8]/15 text-[#5DD8D8]"
                    : "border-white/10 bg-white/[0.03] text-white/40",
                ].join(" ")}
              >
                {d.short}
              </button>
              {h.on ? (
                <>
                  <select aria-label={`${d.short} from`} value={h.start} onChange={(e) => update(d.key, { start: e.target.value })} className={selectClass}>
                    {HALF_HOURS.slice(0, -1).map((t) => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </select>
                  <span className="text-white/30">–</span>
                  <select aria-label={`${d.short} to`} value={h.end} onChange={(e) => update(d.key, { end: e.target.value })} className={selectClass}>
                    {HALF_HOURS.filter((t) => t > h.start).map((t) => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </select>
                </>
              ) : (
                <span className="text-sm text-white/25">Not available</span>
              )}
            </div>
          );
        })}
      </div>
      {message ? (
        <p className={`mt-3 text-sm ${message.tone === "ok" ? "text-[#5DD8D8]" : "text-rose-300"}`}>{message.text}</p>
      ) : null}
      <button
        type="button"
        onClick={() => void save()}
        disabled={saving || loading}
        className="mt-4 w-full rounded-xl bg-gradient-to-r from-cyan-400 to-fuchsia-500 px-5 py-2.5 text-sm font-bold text-[#06121a] disabled:opacity-60 sm:w-auto"
      >
        {saving ? "Saving..." : "Save weekly hours"}
      </button>
    </div>
  );
}
