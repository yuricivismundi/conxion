"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import BookSessionModal from "@/components/teacher/BookSessionModal";
import RequestInfoModal from "@/components/teacher/RequestInfoModal";

type Section = { id: string; label: string };

type Props = {
  userId: string;
  displayName: string;
  avatarUrl?: string | null;
  showTeaching: boolean;
  showAsk?: boolean;
  connectHref: string;
  sections: Section[];
};

/**
 * Phones only (hidden from lg up):
 * - a sticky row of section chips to jump around the page instead of scrolling through it;
 * - a bottom action bar (Book / Ask) that appears once the hero buttons scroll out of view,
 *   sitting above the app's bottom tab bar for signed-in members.
 */
export default function DancePageMobileBar({ userId, displayName, avatarUrl, showTeaching, showAsk = true, connectHref, sections }: Props) {
  const [signedIn, setSignedIn] = useState(false);
  const [heroVisible, setHeroVisible] = useState(true);
  // The booking calendar is on the page too: while it's on screen the bar's Book would be a second way to do the
  // same thing, and the bar covered the "Send booking request" button.
  const [bookInView, setBookInView] = useState(false);
  const [active, setActive] = useState<string | null>(sections[0]?.id ?? null);
  const [bookingOpen, setBookingOpen] = useState(false);
  const [askOpen, setAskOpen] = useState(false);
  const [doneMsg, setDoneMsg] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void supabase.auth.getSession().then(({ data }) => {
      if (!cancelled) setSignedIn(Boolean(data.session));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Show the bottom bar only after the hero buttons have scrolled away.
  useEffect(() => {
    const hero = document.getElementById("dance-hero-cta");
    if (!hero) {
      const timer = window.setTimeout(() => setHeroVisible(false), 0);
      return () => window.clearTimeout(timer);
    }
    const observer = new IntersectionObserver(([entry]) => setHeroVisible(entry.isIntersecting), { threshold: 0 });
    observer.observe(hero);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const book = document.getElementById("book");
    if (!book) return;
    const observer = new IntersectionObserver(([entry]) => setBookInView(entry.isIntersecting), { threshold: 0.05 });
    observer.observe(book);
    return () => observer.disconnect();
  }, []);

  const barHidden = heroVisible || bookInView;

  // Highlight the chip of the section on screen.
  useEffect(() => {
    const nodes = sections.map((section) => document.getElementById(section.id)).filter((node): node is HTMLElement => Boolean(node));
    if (!nodes.length) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((entry) => entry.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]) setActive(visible[0].target.id);
      },
      { rootMargin: "-30% 0px -60% 0px" }
    );
    nodes.forEach((node) => observer.observe(node));
    return () => observer.disconnect();
  }, [sections]);

  function jump(id: string) {
    const node = document.getElementById(id);
    if (!node) return;
    setActive(id);
    window.scrollTo({ top: node.getBoundingClientRect().top + window.scrollY - 64, behavior: "smooth" });
  }

  return (
    <>
      {sections.length > 1 ? (
        <div className="sticky top-0 z-30 -mx-4 mb-6 border-b border-white/[0.06] bg-[#0e0e0e]/92 px-4 py-2.5 backdrop-blur-md sm:-mx-6 sm:px-6 lg:hidden">
          <div className="no-scrollbar flex gap-2 overflow-x-auto">
            {sections.map((section) => (
              <button
                key={section.id}
                type="button"
                onClick={() => jump(section.id)}
                className={[
                  "shrink-0 rounded-full border px-3.5 py-1.5 text-[13px] font-semibold transition-colors",
                  active === section.id
                    ? "border-transparent bg-white text-zinc-900"
                    : "border-white/10 bg-white/[0.04] text-zinc-300",
                ].join(" ")}
              >
                {section.label}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <div
        className={[
          "fixed left-4 right-[5.25rem] z-40 transition-all duration-300 lg:hidden",
          signedIn ? "bottom-[calc(5.5rem+env(safe-area-inset-bottom,0px))]" : "bottom-[calc(1rem+env(safe-area-inset-bottom,0px))]",
          barHidden ? "pointer-events-none translate-y-4 opacity-0" : "translate-y-0 opacity-100",
        ].join(" ")}
        aria-hidden={barHidden}
      >
        {showTeaching ? (
          <div className="flex items-center gap-2 rounded-full border border-white/10 bg-[#141414]/95 p-1.5 shadow-[0_10px_40px_rgba(0,0,0,0.6)] backdrop-blur-md">
            <button
              type="button"
              onClick={() => setBookingOpen(true)}
              tabIndex={barHidden ? -1 : 0}
              className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-full bg-gradient-to-r from-[#c1fffe] to-[#ff51fa] text-[13px] font-black uppercase tracking-wider text-zinc-900"
            >
              <span className="material-symbols-outlined text-[18px]">event_available</span>
              {doneMsg ? "Request sent" : "Book"}
            </button>
            {showAsk ? (
            <button
              type="button"
              onClick={() => setAskOpen(true)}
              tabIndex={barHidden ? -1 : 0}
              className="flex h-11 items-center justify-center gap-1 rounded-full border border-white/15 px-4 text-[13px] font-bold text-white"
            >
              <span className="material-symbols-outlined text-[18px]">chat_bubble</span>
              Ask
            </button>
            ) : null}
          </div>
        ) : (
          <Link
            href={connectHref}
            tabIndex={barHidden ? -1 : 0}
            className="flex h-12 items-center justify-center gap-2 rounded-full bg-gradient-to-r from-[#c1fffe] to-[#ff51fa] text-[13px] font-black uppercase tracking-wider text-zinc-900 shadow-[0_10px_40px_rgba(0,0,0,0.6)]"
          >
            Connect on ConXion
            <span className="material-symbols-outlined text-[18px]">person_add</span>
          </Link>
        )}
      </div>

      {showTeaching ? (
        <>
          <BookSessionModal
            open={bookingOpen}
            teacherUserId={userId}
            teacherName={displayName}
            teacherPhotoUrl={avatarUrl}
            onClose={() => setBookingOpen(false)}
            onSubmitted={(msg) => {
              setDoneMsg(msg);
              setBookingOpen(false);
            }}
          />
          <RequestInfoModal
            open={askOpen}
            recipientUserId={userId}
            recipientName={displayName}
            recipientPhotoUrl={avatarUrl}
            onClose={() => setAskOpen(false)}
            onSubmitted={() => setAskOpen(false)}
          />
        </>
      ) : null}
    </>
  );
}
