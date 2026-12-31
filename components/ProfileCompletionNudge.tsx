"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";

const DISMISSED_KEY = "cx_profile_nudge_dismissed_v1";

type ProfileFields = {
  display_name: string | null;
  avatar_url: string | null;
  city: string | null;
  country: string | null;
  dance_skills: unknown;
  roles: unknown;
  bio?: string | null;
};

// Each step says what to do next (the banner said "83% complete" and Edit profile didn't show what was missing).
function calcCompletion(p: ProfileFields): { pct: number; next: { label: string; href: string } | null } {
  const skills = p.dance_skills && typeof p.dance_skills === "object" ? Object.keys(p.dance_skills) : [];
  const roles = Array.isArray(p.roles) ? p.roles : [];
  const steps: Array<{ done: boolean; label: string; href: string }> = [
    { done: Boolean(p.display_name?.trim()), label: "Add your name", href: "/me/edit" },
    { done: Boolean(p.avatar_url), label: "Add a photo", href: "/me/edit?need=photo" },
    { done: Boolean(p.city?.trim() && p.country?.trim()), label: "Add your city", href: "/me/edit" },
    { done: skills.length > 0, label: "Add your dance styles", href: "/me/edit" },
    { done: roles.length > 0, label: "Add your role", href: "/me/edit" },
    { done: (p.bio ?? "").trim().length >= 40, label: "Write a short About you", href: "/me/edit" },
  ];
  const done = steps.filter((step) => step.done).length;
  const next = steps.find((step) => !step.done) ?? null;
  return { pct: Math.round((done / steps.length) * 100), next: next ? { label: next.label, href: next.href } : null };
}

export default function ProfileCompletionNudge() {
  const [pct, setPct] = useState<number | null>(null);
  const [next, setNext] = useState<{ label: string; href: string } | null>(null);
  const [dismissed, setDismissed] = useState(() => typeof window !== "undefined" && Boolean(localStorage.getItem(DISMISSED_KEY)));

  useEffect(() => {
    if (dismissed) return;
    (async () => {
      const { data: auth } = await supabase.auth.getUser();
      if (!auth.user) return;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data } = await (supabase as any)
        .from("profiles")
        .select("display_name,avatar_url,city,country,dance_skills,roles,bio")
        .eq("user_id", auth.user.id)
        .maybeSingle();
      if (!data) return;
      const completion = calcCompletion(data as ProfileFields);
      if (completion.pct < 100) {
        setPct(completion.pct);
        setNext(completion.next);
      }
    })();
  }, [dismissed]);

  if (dismissed || pct === null || pct >= 100) return null;

  return (
    // Phones: one slim row (the step is on the button), so it doesn't push the page down.
    <div className="mb-3 flex items-center justify-between gap-2.5 rounded-2xl border border-cyan-300/15 bg-[#0c1118] px-3 py-2 sm:mb-4 sm:gap-3 sm:px-4 sm:py-3">
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-semibold text-white sm:text-sm">
          <span className="sm:hidden">Profile {pct}% complete</span>
          <span className="hidden sm:inline">Your profile is {pct}% complete</span>
        </p>
        {next ? <p className="mt-0.5 hidden text-xs text-white/55 sm:block">Next: {next.label.toLowerCase()}</p> : null}
        <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-white/10 sm:h-1.5">
          <div
            className="h-full rounded-full transition-all duration-500"
            style={{ width: `${pct}%`, backgroundImage: "linear-gradient(90deg,#00F5FF,#FF00FF)" }}
          />
        </div>
      </div>
      <Link
        href={next?.href ?? "/me/edit"}
        className="shrink-0 rounded-lg bg-[linear-gradient(135deg,#00F5FF,#FF00FF)] px-3 py-1.5 text-xs font-bold text-[#071116]"
      >
        {next?.label ?? "Finish setup"}
      </Link>
      <button
        type="button"
        aria-label="Dismiss"
        onClick={() => { localStorage.setItem(DISMISSED_KEY, "1"); setDismissed(true); }}
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-slate-500 hover:text-white"
      >
        <span className="material-symbols-outlined text-[14px]">close</span>
      </button>
    </div>
  );
}
