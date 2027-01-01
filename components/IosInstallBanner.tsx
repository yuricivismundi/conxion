"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { supabase } from "@/lib/supabase/client";
import { isNativeApp } from "@/lib/native-app";

const DISMISSED_KEY = "cx_ios_install_dismissed_v1";
const VISITS_KEY = "cx_ios_install_visits_v1";
// Not on someone's first look at a shared link: only signed-in members, from their 3rd visit.
const MIN_VISITS = 3;
const HIDDEN_PREFIXES = ["/auth", "/onboarding", "/admin"];

export default function IosInstallBanner() {
  const [visible, setVisible] = useState(false);
  const pathname = usePathname() ?? "/";

  useEffect(() => {
    // Only in Safari on iOS (no install prompt API there), not when already installed,
    // never shown twice, and only for signed-in members who keep coming back.
    let cancelled = false;
    try {
      if (window.matchMedia("(display-mode: standalone)").matches) return;
      if (isNativeApp()) return; // already in the App Store app
      if (localStorage.getItem(DISMISSED_KEY)) return;
      if (!/iPhone|iPad|iPod/i.test(navigator.userAgent)) return;
      if (pathname === "/" || HIDDEN_PREFIXES.some((prefix) => pathname.startsWith(prefix))) return;
    } catch {
      return;
    }
    void supabase.auth.getSession().then(({ data }) => {
      if (cancelled || !data.session) return;
      try {
        const today = new Date().toISOString().slice(0, 10);
        const raw = localStorage.getItem(VISITS_KEY) ?? "";
        const [lastDay, countText] = raw.split("|");
        const count = (Number(countText) || 0) + (lastDay === today ? 0 : 1);
        localStorage.setItem(VISITS_KEY, `${today}|${count}`);
        if (count < MIN_VISITS) return;
        setVisible(true);
        localStorage.setItem(DISMISSED_KEY, "1");
      } catch {
        /* storage blocked: skip the banner */
      }
    });
    return () => {
      cancelled = true;
    };
  }, [pathname]);

  if (!visible) return null;

  return (
    <div className="fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom,0px))] left-4 right-4 z-[9400] md:hidden">
      <div className="sheet-up flex items-start gap-3 rounded-2xl border border-white/10 bg-[#0c1118] px-4 py-3 shadow-[0_8px_32px_rgba(0,0,0,0.5)]">
        <span className="material-symbols-outlined mt-0.5 shrink-0 text-[22px] text-cyan-300">ios_share</span>
        <div className="min-w-0 flex-1 text-sm text-slate-300">
          Install ConXion: tap{" "}
          <span className="inline-flex items-center gap-0.5 font-semibold text-white">
            <span className="material-symbols-outlined text-[14px]">ios_share</span> Share
          </span>{" "}
          then <span className="font-semibold text-white">Add to Home Screen</span>
        </div>
        <button
          type="button"
          aria-label="Dismiss"
          onClick={() => { try { localStorage.setItem(DISMISSED_KEY, "1"); } catch { /* ignore */ } setVisible(false); }}
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-slate-500 hover:text-white"
        >
          <span className="material-symbols-outlined text-[14px]">close</span>
        </button>
      </div>
    </div>
  );
}
