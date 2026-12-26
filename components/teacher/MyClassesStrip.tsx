"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { formatShortDate, formatShortTime } from "@/lib/teacher-bookings";

type BookingRow = {
  id: string;
  teacher_id: string;
  session_date: string;
  session_time: string;
  duration_min: number | null;
  status: string;
};

type TeacherProfile = { user_id: string; display_name: string | null; avatar_url: string | null };

/**
 * Upcoming private classes the member asked for (pending or confirmed).
 * Before, a student could only find their bookings by scrolling Messages.
 * Renders nothing when there are none, so Activity doesn't get another empty box.
 */
export default function MyClassesStrip() {
  const [rows, setRows] = useState<BookingRow[]>([]);
  const [teachers, setTeachers] = useState<Record<string, TeacherProfile>>({});

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) return;
      const res = await fetch("/api/teacher-bookings", { headers: { Authorization: `Bearer ${token}` } }).catch(() => null);
      const json = (await res?.json().catch(() => null)) as { ok?: boolean; bookings?: BookingRow[]; teacherProfiles?: TeacherProfile[] } | null;
      if (cancelled || !json?.ok) return;
      const today = new Date().toLocaleDateString("en-CA");
      const upcoming = (json.bookings ?? [])
        .filter((b) => (b.status === "pending" || b.status === "accepted") && b.session_date >= today)
        .sort((a, b) => `${a.session_date} ${a.session_time}`.localeCompare(`${b.session_date} ${b.session_time}`));
      const map: Record<string, TeacherProfile> = {};
      for (const p of json.teacherProfiles ?? []) map[p.user_id] = p;
      setTeachers(map);
      setRows(upcoming);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (!rows.length) return null;

  return (
    <section className="mb-6">
      <div className="mb-3 flex items-center gap-2">
        <h2 className="text-lg font-bold text-white">My classes</h2>
        <span className="rounded-full border border-white/10 px-2 py-0.5 text-[11px] font-bold text-white/60">{rows.length}</span>
      </div>
      <ul className="divide-y divide-white/[0.06] rounded-2xl border border-white/10 bg-white/[0.03] px-3">
        {rows.map((b) => {
          const teacher = teachers[b.teacher_id];
          const [, month, day] = b.session_date.split("-");
          const monthLabel = new Date(Number(b.session_date.slice(0, 4)), Number(month) - 1, 1)
            .toLocaleDateString("en-US", { month: "short" })
            .toUpperCase();
          const confirmed = b.status === "accepted";
          return (
            <li key={b.id}>
              <Link href={`/messages?to=${encodeURIComponent(b.teacher_id)}`} className="flex items-center gap-3 py-2.5">
                <div className="flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-xl border border-cyan-300/25 bg-cyan-300/[0.08]">
                  <span className="text-[9px] font-bold uppercase tracking-wider text-cyan-200">{monthLabel}</span>
                  <span className="text-[18px] font-extrabold leading-none text-white">{Number(day)}</span>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[15px] font-semibold text-white">Private class · {teacher?.display_name ?? "Teacher"}</p>
                  <p className="truncate text-[12px] text-slate-400">
                    {formatShortDate(b.session_date)} · {formatShortTime(b.session_time)}
                    {b.duration_min ? ` · ${b.duration_min} min` : ""}
                  </p>
                </div>
                <span
                  className={
                    confirmed
                      ? "shrink-0 rounded-full border border-emerald-300/30 bg-emerald-400/10 px-2 py-0.5 text-[11px] font-semibold text-emerald-300"
                      : "shrink-0 rounded-full border border-amber-300/30 bg-amber-400/10 px-2 py-0.5 text-[11px] font-semibold text-amber-300"
                  }
                >
                  {confirmed ? "Confirmed" : "Waiting"}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
