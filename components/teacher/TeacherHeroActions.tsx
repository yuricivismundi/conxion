"use client";

import { useEffect, useState } from "react";

/** Fired by the booking section when there are no open slots: "Ask for a private class". */
export const OPEN_REQUEST_INFO_EVENT = "cx:open-request-info";
import BookSessionModal from "@/components/teacher/BookSessionModal";
import RequestInfoModal from "@/components/teacher/RequestInfoModal";

type Props = {
  userId: string;
  displayName: string;
  avatarUrl?: string | null;
  variant?: "hero" | "cta";
  /** False when the teacher switched info requests off: hide "Request info". */
  showRequestInfo?: boolean;
};

export default function TeacherHeroActions({ userId, displayName, avatarUrl, variant = "hero", showRequestInfo = true }: Props) {
  const [requestInfoOpen, setRequestInfoOpen] = useState(false);
  const [bookingOpen, setBookingOpen] = useState(false);
  const [bookingSuccessMsg, setBookingSuccessMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    const open = () => setRequestInfoOpen(true);
    window.addEventListener(OPEN_REQUEST_INFO_EVENT, open);
    return () => window.removeEventListener(OPEN_REQUEST_INFO_EVENT, open);
  }, []);

  // Back from creating an account to ask a question: reopen the form (their message is restored there).
  useEffect(() => {
    if (variant !== "hero") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("ask") !== "1") return;
    params.delete("ask");
    const rest = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${rest ? `?${rest}` : ""}`);
    const timer = window.setTimeout(() => setRequestInfoOpen(true), 0);
    return () => window.clearTimeout(timer);
  }, [variant]);

  if (variant === "cta") {
    return (
      <>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => setBookingOpen(true)}
            className="inline-block rounded-full bg-gradient-to-r from-[#c1fffe] to-[#ff51fa] px-12 py-5 text-base font-black uppercase tracking-widest text-zinc-900 shadow-[0_0_50px_rgba(255,81,250,0.3)] transition-transform hover:scale-105"
          >
            {bookingSuccessMsg ?? "Book Session"}
          </button>
          <button
            type="button"
            onClick={() => setRequestInfoOpen(true)}
            className="inline-block rounded-full border border-white/20 bg-white/[0.04] px-8 py-5 text-sm font-black uppercase tracking-widest text-white transition hover:bg-white/[0.08]"
          >
            {successMsg ?? "Request Information Package"}
          </button>
        </div>

        <RequestInfoModal
          open={requestInfoOpen}
          recipientUserId={userId}
          recipientName={displayName}
          onClose={() => setRequestInfoOpen(false)}
          onSubmitted={(msg) => {
            setSuccessMsg(msg);
            setRequestInfoOpen(false);
          }}
        />

        <BookSessionModal
          open={bookingOpen}
          teacherUserId={userId}
          teacherName={displayName}
          teacherPhotoUrl={avatarUrl}
          onClose={() => setBookingOpen(false)}
          onSubmitted={(msg) => {
            setBookingSuccessMsg(msg);
            setBookingOpen(false);
          }}
        />
      </>
    );
  }

  return (
    <>
      <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-3 pt-6">
        <button
          type="button"
          onClick={() => setBookingOpen(true)}
          className="bg-gradient-to-r from-[#c1fffe] to-[#ff51fa] text-zinc-900 px-8 py-4 rounded-full font-black uppercase text-sm tracking-widest flex items-center justify-center gap-2 hover:scale-105 transition-transform shadow-[0_0_30px_rgba(193,255,254,0.3)]"
        >
          {bookingSuccessMsg ?? "Book Session"}
          <span className="material-symbols-outlined text-[18px]">event_available</span>
        </button>

        {showRequestInfo ? (
        <button
          type="button"
          onClick={() => setRequestInfoOpen(true)}
          className="border border-white/20 bg-white/[0.04] text-white px-8 py-4 rounded-full font-black uppercase text-sm tracking-widest flex items-center justify-center gap-2 hover:bg-white/[0.08] transition-colors"
        >
          {successMsg ? "Request sent" : "Request Info"}
          <span className="material-symbols-outlined text-[18px]">{successMsg ? "check" : "arrow_forward"}</span>
        </button>
        ) : null}
      </div>

      <RequestInfoModal
        open={requestInfoOpen}
        recipientUserId={userId}
        recipientName={displayName}
        recipientPhotoUrl={avatarUrl}
        onClose={() => setRequestInfoOpen(false)}
        onSubmitted={(msg) => {
          setSuccessMsg(msg);
          setRequestInfoOpen(false);
        }}
      />

      <BookSessionModal
        open={bookingOpen}
        teacherUserId={userId}
        teacherName={displayName}
        teacherPhotoUrl={avatarUrl}
        onClose={() => setBookingOpen(false)}
        onSubmitted={(msg) => {
          setBookingSuccessMsg(msg);
          setBookingOpen(false);
        }}
      />
    </>
  );
}
