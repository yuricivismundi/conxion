"use client";

import { EARLY_ACCESS_ENABLED } from "@/lib/billing/early-access";
import { fetchNotificationsUnreadCount } from "@/lib/notifications/client";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { APP_LANGUAGE_PICKER_ENABLED, useAppLanguage, type AppLanguage } from "@/components/AppLanguageProvider";
import { BLOG_ENABLED } from "@/content/blog/posts";
import NotificationsBell from "@/components/NotificationsBell";
import { OPEN_BETA_FEEDBACK_EVENT } from "@/components/feedback/BetaFeedbackButton";
import { fetchUnreadThreadTokens } from "@/lib/messages/unread";
import { cx } from "@/lib/cx";
import { useTour } from "@/components/tour/TourContext";

// hideMobileTabBar: full-screen views with their own back button (a chat thread on a phone) hide the bottom nav.
type NavProps = { title?: string; hideMobileTabBar?: boolean };


const LOCAL_MANUAL_UNREAD_STORAGE_KEY = "cx_messages_manual_unread_v1";

function readManualUnreadThreadTokensFromStorage(): Set<string> {
  if (typeof window === "undefined") return new Set<string>();
  try {
    const raw = window.localStorage.getItem(LOCAL_MANUAL_UNREAD_STORAGE_KEY);
    if (!raw) return new Set<string>();
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== "object") return new Set<string>();
    const tokens = new Set<string>();
    Object.entries(parsed).forEach(([token, value]) => {
      if (value === true && token.trim().length > 0) tokens.add(token);
    });
    return tokens;
  } catch {
    return new Set<string>();
  }
}

function writeManualUnreadThreadTokensToStorage(tokens: Set<string>): void {
  if (typeof window === "undefined") return;
  try {
    if (tokens.size === 0) {
      window.localStorage.removeItem(LOCAL_MANUAL_UNREAD_STORAGE_KEY);
      return;
    }
    const obj: Record<string, true> = {};
    tokens.forEach((token) => { obj[token] = true; });
    window.localStorage.setItem(LOCAL_MANUAL_UNREAD_STORAGE_KEY, JSON.stringify(obj));
  } catch {
    // ignore quota / serialization errors
  }
}

export default function Nav({ title, hideMobileTabBar = false }: NavProps) {
  const pathname = usePathname();
  const { t, language, setLanguage, options: languageOptions } = useAppLanguage();
  const { openWelcome } = useTour();
  const [menuOpen, setMenuOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [authResolved, setAuthResolved] = useState(false);
  const [unreadMessageThreads, setUnreadMessageThreads] = useState(0);
  const [unreadMessagesLoading, setUnreadMessagesLoading] = useState(false);
  // Phones have no bell (it lives in the desktop header): show unread notifications on "My Profile" and in its menu.
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    const refreshAuthState = async () => {
      try {
        const { data: sessionData } = await supabase.auth.getSession();
        const userId = sessionData.session?.user?.id ?? null;

        if (!userId) {
          if (!cancelled) {
            setCurrentUserId(null);
            setIsAuthenticated(false);
            setIsAdmin(false);
            setAuthResolved(true);
            setUnreadMessageThreads(0);
          }
          return;
        }

        // Verify the profile row exists BEFORE showing authenticated UI.
        // This prevents a flash of the auth menu for stale/incomplete sessions.
        const profileExistsRes = await supabase
          .from("profiles")
          .select("user_id")
          .eq("user_id", userId)
          .maybeSingle();

        const profileMissing =
          !profileExistsRes.error && !profileExistsRes.data;

        if (profileMissing) {
          // A brand-new member has a session but no profile until they finish /onboarding/start.
          // Never sign them out here (this also runs in other open tabs and used to kick new
          // members out mid-signup); send this tab to finish signup instead.
          const path = typeof window !== "undefined" ? window.location.pathname : "";
          if (!path.startsWith("/onboarding") && !path.startsWith("/auth")) {
            window.location.assign("/onboarding/start");
          }
          if (!cancelled) {
            setIsAuthenticated(false);
            setCurrentUserId(null);
            setIsAdmin(false);
            setAuthResolved(true);
          }
          return;
        }

        // Profile confirmed — now show authenticated UI
        if (!cancelled) {
          setCurrentUserId(userId);
          setIsAuthenticated(true);
          setAuthResolved(true);
          setUnreadMessagesLoading(true);
        }

        // "Opened the app" for admin stats: stamp last_seen_at at most every 30 minutes per device.
        // (It never ran before: a Supabase query only runs once it's awaited or .then() is called.)
        try {
          const SEEN_KEY = "cx_last_seen_stamp_v1";
          const last = Number(window.localStorage.getItem(SEEN_KEY) || 0);
          if (Date.now() - last > 30 * 60 * 1000) {
            window.localStorage.setItem(SEEN_KEY, String(Date.now()));
            void supabase
              .from("profiles")
              .update({ last_seen_at: new Date().toISOString() })
              .eq("user_id", userId)
              .then(() => undefined, () => undefined);
          }
        } catch {
          /* storage blocked: skip */
        }

        const { data: admin, error: adminErr } = await supabase
          .from("admins")
          .select("user_id")
          .eq("user_id", userId)
          .maybeSingle();

        if (!cancelled) {
          setIsAdmin(Boolean(admin) && !adminErr);
        }
      } catch {
        if (!cancelled) {
          setCurrentUserId(null);
          setIsAuthenticated(false);
          setIsAdmin(false);
          setAuthResolved(true);
        }
      }
    };

    void refreshAuthState();

    const { data: authSub } = supabase.auth.onAuthStateChange((_event, session) => {
      const userId = session?.user?.id ?? null;
      // Don't set isAuthenticated=true here — refreshAuthState will verify the
      // profile exists first, then set it. Only handle sign-out immediately.
      if (!userId) {
        setCurrentUserId(null);
        setIsAuthenticated(false);
        setAuthResolved(true);
        setUnreadMessagesLoading(false);
        setIsAdmin(false);
        setUnreadMessageThreads(0);
        return;
      }
      // For sign-in events, let refreshAuthState verify the profile before showing auth UI
      void refreshAuthState();
    });

    return () => {
      cancelled = true;
      authSub.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setInterval> | null = null;

    const refreshUnreadMessages = async () => {
      if (!isAuthenticated || !currentUserId) {
        if (!cancelled) {
          setUnreadMessageThreads(0);
          setUnreadMessagesLoading(false);
        }
        return;
      }

      const unreadRes = await fetchUnreadThreadTokens(currentUserId);
      if (cancelled) return;
      if (!unreadRes.error) {
        // Prune the localStorage manual-unread set against the live DB unread set,
        // so stale tokens for archived/closed threads can't keep inflating the badge.
        // Only manual-unread tokens that ALSO appear as DB-unread are kept — those
        // are still legitimately unread on the server side.
        const manualTokens = readManualUnreadThreadTokensFromStorage();
        const pruned = new Set<string>();
        for (const token of manualTokens) {
          if (unreadRes.tokens.has(token)) pruned.add(token);
        }
        writeManualUnreadThreadTokensToStorage(pruned);
        // The badge count == DB-tracked unread incoming threads. Manual flags do
        // not add to it (they're a per-thread UX flag only).
        setUnreadMessageThreads(unreadRes.tokens.size);
      }
      setUnreadMessagesLoading(false);
    };

    const refreshUnreadNotifications = async () => {
      if (!isAuthenticated || !currentUserId) {
        if (!cancelled) setUnreadNotifications(0);
        return;
      }
      const res = await fetchNotificationsUnreadCount();
      if (!cancelled && !res.error) setUnreadNotifications(res.count);
    };

    void refreshUnreadMessages();
    void refreshUnreadNotifications();
    let ticks = 0;
    if (isAuthenticated) {
      timer = setInterval(() => {
        void refreshUnreadMessages();
        // Notifications change less often: every 30 s.
        ticks += 1;
        if (ticks % 3 === 0) void refreshUnreadNotifications();
      }, 10_000);
    }

    const onStorage = (event: StorageEvent) => {
      if (event.key && event.key !== LOCAL_MANUAL_UNREAD_STORAGE_KEY) return;
      void refreshUnreadMessages();
    };
    const onManualUnreadChanged = () => {
      void refreshUnreadMessages();
    };
    // Optimistic instant clear: when a thread is opened, decrement immediately
    // without waiting for the DB round-trip or the next poll.
    const onThreadRead = () => {
      setUnreadMessageThreads((prev) => Math.max(0, prev - 1));
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("cx:manual-unread-changed", onManualUnreadChanged as EventListener);
    window.addEventListener("cx:thread-read", onThreadRead as EventListener);

    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("cx:manual-unread-changed", onManualUnreadChanged as EventListener);
      window.removeEventListener("cx:thread-read", onThreadRead as EventListener);
    };
  }, [currentUserId, isAuthenticated, pathname]);

  useEffect(() => {
    const onPointer = (event: MouseEvent) => {
      if (!menuRef.current) return;
      if (!menuRef.current.contains(event.target as Node)) setMenuOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  const tabs = [
    { href: "/events", label: t("nav.events"), icon: "calendar_today", tourId: "events" },
    { href: "/connections", label: t("nav.discover"), icon: "explore", tourId: "discover" },
    { href: "/messages", label: t("nav.messages"), icon: "chat", tourId: "messages" },
    { href: "/network", label: t("nav.network"), icon: "hub", tourId: "network" },
    { href: "/activity", label: t("nav.trips"), icon: "dashboard_customize", tourId: "activity" },
  ];

  async function signOut() {
    try {
      await supabase.auth.signOut({ scope: "local" });
    } catch {
      // ignore sign-out network errors and continue with local redirect.
    }
    // Someone who just logged out most likely logs back in (or switches account): open on Log in.
    window.location.assign("/auth?mode=login");
  }

  const activeTab = (() => {
    if (pathname?.startsWith("/discover")) return "/discover";
    if (pathname?.startsWith("/network")) return "/network";
    if (pathname?.startsWith("/connections/requests")) return "/network";
    if (pathname?.startsWith("/references")) return "/network";
    if (pathname?.startsWith("/connections")) return "/discover";
    if (pathname?.startsWith("/messages")) return "/messages";
    
    // Check if we're on the group creation page
    if (pathname?.startsWith("/events/new")) {
      // For group creation, always return "/events" to avoid hydration mismatch
      // The query parameter check causes hydration errors
      return "/events";
    }
    
    if (pathname?.startsWith("/events")) return "/events";
    if (pathname?.startsWith("/activity")) return "/activity";
    if (pathname?.startsWith("/trips")) return "/activity";
    if (pathname?.startsWith("/dashboard")) return "/account";
    if (pathname?.startsWith("/my-space")) return "/account";
    if (pathname?.startsWith("/dance-space")) return "/account";
    if (pathname?.startsWith("/me/edit")) return "/account";
    if (pathname?.startsWith("/control-center")) return "/account";
    if (pathname?.startsWith("/account-settings") || pathname?.startsWith("/settings")) return "/account";
    if (pathname?.startsWith("/profile/")) {
      return currentUserId && pathname.startsWith(`/profile/${currentUserId}`) ? "/account" : "";
    }
    return "";
  })();
  const accountHref = currentUserId ? `/profile/${currentUserId}` : "/account-settings";
  const myProfileActive = activeTab === "/account";
  const isPublicContext = !authResolved || !isAuthenticated;

  return (
    <>
    <header className="sticky top-0 z-50 hidden border-b border-[#2A2A2A] bg-[#0A0A0A]/95 backdrop-blur-md md:block">
      <div className="mx-auto flex h-16 w-full max-w-[1440px] items-center justify-between px-4">
        <div className="flex items-center gap-4 lg:gap-7">
          <Link href={isPublicContext ? "/" : "/events"} className="flex items-center">
            <div className="relative h-11 w-[132px] overflow-hidden sm:h-12 sm:w-[150px]">
              <Image src="/branding/CONXION-3-tight.png" alt="ConXion" fill sizes="150px" className="object-contain object-left" priority />
            </div>
          </Link>

          {!isPublicContext ? (
            <nav className="hidden items-center gap-3 md:flex lg:gap-5">
              {tabs.map((tab) => {
                const active = activeTab === tab.href;
                const showMessagesLoading = tab.href === "/messages" && unreadMessagesLoading;
                const showMessagesBadge = tab.href === "/messages" && !unreadMessagesLoading && unreadMessageThreads > 0;
                const showMessagesDot = tab.href === "/messages" && !unreadMessagesLoading && unreadMessageThreads > 0;
                return (
                  <Link
                    key={tab.href}
                    href={tab.href}
                    data-tour={tab.tourId}
                    className={cx(
                      "group relative flex min-h-10 items-center gap-2 rounded-full px-2.5 py-2 text-sm font-medium transition-colors",
                      active ? "text-white" : "text-gray-500 hover:text-white"
                    )}
                  >
                    <span className="relative inline-flex">
                      <span
                        className={cx(
                          "material-symbols-outlined text-[22px]",
                          active ? "text-[#22d3ee]" : "group-hover:text-[#22d3ee]"
                        )}
                      >
                        {tab.icon}
                      </span>
                    </span>
                    <span className="inline-flex items-center gap-1 whitespace-nowrap">
                      {tab.label}
                      {showMessagesDot ? (
                        <span className="h-2.5 w-2.5 rounded-full border border-[#0A0A0A] bg-[#db2777] shadow-[0_0_10px_rgba(219,39,119,0.75)]" />
                      ) : null}
                      {showMessagesLoading ? <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-white/[0.16]" /> : null}
                    </span>
                    {showMessagesBadge ? (
                      <span className="rounded-full bg-gradient-to-r from-[#00F5FF] to-[#FF00FF] px-1.5 py-[1px] text-[10px] font-black text-black shadow-[0_0_12px_rgba(0,245,255,0.42)]">
                        {unreadMessageThreads > 99 ? "99+" : unreadMessageThreads}
                      </span>
                    ) : null}
                    {showMessagesLoading ? <span className="h-4 w-7 animate-pulse rounded-full bg-white/[0.08]" /> : null}
                    {active ? (
                      <span className="absolute -bottom-[22px] left-0 right-0 h-[2px] bg-[#22d3ee] shadow-[0_0_8px_rgba(34,211,238,0.8)]" />
                    ) : null}
                  </Link>
                );
              })}
            </nav>
          ) : null}
        </div>

        {!authResolved ? (
          <div className="flex items-center gap-2">
            <div className="h-9 w-20 rounded-full border border-white/10 bg-white/[0.03] animate-pulse" />
            <div className="h-9 w-20 rounded-full border border-white/10 bg-white/[0.03] animate-pulse" />
          </div>
        ) : isPublicContext ? (
          <div className="flex items-center gap-2">
            {BLOG_ENABLED ? (
              <Link
                href="/blog"
                className="hidden min-h-10 items-center justify-center rounded-full border border-white/12 bg-white/[0.03] px-4 py-2 text-sm font-medium text-white/75 transition hover:border-white/20 hover:text-white sm:inline-flex"
              >
                Blog
              </Link>
            ) : null}
            <Link
              href="/auth"
              className="inline-flex min-h-10 items-center justify-center rounded-full border border-white/15 bg-white/5 px-4 py-2 text-sm font-medium text-white/80 transition hover:border-white/30 hover:text-white"
            >
              {t("nav.login")}
            </Link>
            <Link
              href="/auth"
              className="inline-flex min-h-10 items-center justify-center rounded-full bg-gradient-to-r from-[#00F5FF] to-[#FF00FF] px-4 py-2 text-sm font-bold text-black shadow-[0_0_18px_rgba(0,245,255,0.22)] transition hover:opacity-90"
            >
              {t("nav.join")}
            </Link>
          </div>
        ) : (
          <div className="flex items-center gap-1.5 sm:gap-2">
            <Link
              href={accountHref}
              className={cx(
                "group relative hidden sm:flex min-h-10 items-center gap-2 rounded-full px-3 py-2 text-sm font-medium transition-colors",
                myProfileActive ? "text-white" : "text-gray-500 hover:text-white"
              )}
            >
              <span
                className={cx(
                  "material-symbols-outlined text-[22px]",
                  myProfileActive ? "text-[#22d3ee]" : "group-hover:text-[#22d3ee]"
                )}
              >
                person
              </span>
              <span className="hidden sm:inline whitespace-nowrap">{t("nav.mySpace")}</span>
              {myProfileActive ? (
                <span className="absolute -bottom-[22px] left-0 right-0 h-[2px] bg-[#22d3ee] shadow-[0_0_8px_rgba(34,211,238,0.8)]" />
              ) : null}
            </Link>
            <NotificationsBell />
            <div className="relative" ref={menuRef}>
              <button
                type="button"
                onClick={() => setMenuOpen((prev) => !prev)}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                className="group flex min-h-10 items-center gap-2 rounded-full px-3 py-2 text-sm font-medium text-gray-500 transition-colors hover:text-white"
              >
                <span className="material-symbols-outlined text-[22px] group-hover:text-[#22d3ee]">settings</span>
                <span className="hidden sm:inline">{t("nav.settings")}</span>
                <span className="material-symbols-outlined text-lg hidden sm:inline">expand_more</span>
              </button>

              {menuOpen ? (
                <div
                  role="menu"
                  className="absolute right-0 top-[52px] w-48 rounded-2xl border border-white/10 bg-[#121414] p-1 text-sm shadow-[0_20px_45px_rgba(0,0,0,0.35)]"
                >
                  <Link
                    href="/me/edit"
                    className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-white/80 hover:bg-white/5 hover:text-white"
                  >
                    {t("nav.profileSettings")}
                  </Link>
                  <Link
                    href="/account-settings"
                    className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-white/80 hover:bg-white/5 hover:text-white"
                  >
                    {t("nav.accountSettings")}
                  </Link>
                  <Link
                    href="/pricing"
                    className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-white/80 hover:bg-white/5 hover:text-white"
                  >
                    {EARLY_ACCESS_ENABLED ? "Founding member perks" : "Upgrade your plan"}
                  </Link>
                  {EARLY_ACCESS_ENABLED ? (
                    <Link
                      href="/pricing?invite=1"
                      className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-white/80 hover:bg-white/5 hover:text-white"
                    >
                      Invite dancers
                    </Link>
                  ) : null}
                  <Link
                    href="/notifications"
                    className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-white/80 hover:bg-white/5 hover:text-white"
                  >
                    {t("nav.notifications")}
                  </Link>
                  {isAdmin ? (
                    <Link
                      href="/admin/space"
                      className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-white/80 hover:bg-white/5 hover:text-white"
                    >
                      {t("nav.adminConsole")}
                    </Link>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => { setMenuOpen(false); openWelcome(); }}
                    className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-white/80 hover:bg-white/5 hover:text-white"
                  >
                    <span className="material-symbols-outlined text-[18px]">explore</span>
                    Take a tour
                  </button>
                  <button
                    type="button"
                    onClick={signOut}
                    className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-white/70 hover:bg-white/5 hover:text-white"
                  >
                    {t("nav.logout")}
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        )}
      </div>
      {title ? <div className="mx-auto w-full max-w-[1440px] px-4 pb-3 text-sm text-white/55 sm:px-6">{title}</div> : null}
    </header>
    {!isPublicContext ? (
      <>
        {/* Mobile settings sheet */}
        {mobileMenuOpen ? (
          <>
            <div
              className="fixed inset-0 z-[70] bg-black/60 md:hidden"
              onClick={() => setMobileMenuOpen(false)}
            />
            <div className="fixed inset-x-0 bottom-0 z-[80] max-h-[85vh] overflow-y-auto rounded-t-2xl border-t border-white/10 bg-[#111318] px-4 pt-5 pb-[calc(env(safe-area-inset-bottom)+24px)] md:hidden">
              <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-white/20" />
              {/* Beta feedback lives here on phones (a floating button covered page content). */}
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  window.dispatchEvent(new Event(OPEN_BETA_FEEDBACK_EVENT));
                }}
                className="mb-2 flex w-full items-center gap-3 rounded-xl border border-fuchsia-300/20 bg-fuchsia-400/[0.06] px-3 py-3 text-left text-fuchsia-100 hover:bg-fuchsia-400/[0.1]"
              >
                <span className="material-symbols-outlined text-[20px]">campaign</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold">Beta feedback</span>
                  <span className="block text-[11px] text-fuchsia-100/55">Something broken or an idea? Yuri reads every message.</span>
                </span>
              </button>
              <Link
                href={accountHref}
                onClick={() => setMobileMenuOpen(false)}
                className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-white/80 hover:bg-white/5 hover:text-white"
              >
                <span className="material-symbols-outlined text-[20px]">person</span>
                <span className="text-sm font-medium">My Profile</span>
              </Link>
              <Link
                href="/me/edit"
                onClick={() => setMobileMenuOpen(false)}
                className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-white/80 hover:bg-white/5 hover:text-white"
              >
                <span className="material-symbols-outlined text-[20px]">manage_accounts</span>
                <span className="text-sm font-medium">{t("nav.profileSettings")}</span>
              </Link>
              <Link
                href="/account-settings"
                onClick={() => setMobileMenuOpen(false)}
                className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-white/80 hover:bg-white/5 hover:text-white"
              >
                <span className="material-symbols-outlined text-[20px]">settings</span>
                <span className="text-sm font-medium">{t("nav.accountSettings")}</span>
              </Link>
              <Link
                href="/notifications"
                onClick={() => setMobileMenuOpen(false)}
                className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-white/80 hover:bg-white/5 hover:text-white"
              >
                <span className="material-symbols-outlined text-[20px]">notifications</span>
                <span className="text-sm font-medium">{t("nav.notifications")}</span>
                {unreadNotifications > 0 ? (
                  <span className="ml-auto rounded-full bg-gradient-to-r from-[#00F5FF] to-[#FF00FF] px-2 py-0.5 text-[11px] font-black text-black">
                    {unreadNotifications > 99 ? "99+" : unreadNotifications}
                  </span>
                ) : null}
              </Link>
              <Link
                href="/pricing"
                onClick={() => setMobileMenuOpen(false)}
                className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-white/80 hover:bg-white/5 hover:text-white"
              >
                <span className="material-symbols-outlined text-[20px]">workspace_premium</span>
                <span className="text-sm font-medium">{EARLY_ACCESS_ENABLED ? "Founding member perks" : "Upgrade your plan"}</span>
              </Link>
              {EARLY_ACCESS_ENABLED ? (
                <Link
                  href="/pricing?invite=1"
                  onClick={() => setMobileMenuOpen(false)}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-white/80 hover:bg-white/5 hover:text-white"
                >
                  <span className="material-symbols-outlined text-[20px]">group_add</span>
                  <span className="text-sm font-medium">Invite dancers</span>
                </Link>
              ) : null}
              {isAdmin ? (
                <Link
                  href="/admin/space"
                  onClick={() => setMobileMenuOpen(false)}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-white/80 hover:bg-white/5 hover:text-white"
                >
                  <span className="material-symbols-outlined text-[20px]">admin_panel_settings</span>
                  <span className="text-sm font-medium">{t("nav.adminConsole")}</span>
                </Link>
              ) : null}
              <button
                type="button"
                onClick={() => { setMobileMenuOpen(false); openWelcome(); }}
                className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-white/80 hover:bg-white/5 hover:text-white"
              >
                <span className="material-symbols-outlined text-[20px]">explore</span>
                <span className="text-sm font-medium">Take a tour</span>
              </button>
              <button
                type="button"
                onClick={() => { setMobileMenuOpen(false); void signOut(); }}
                className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-white/70 hover:bg-white/5 hover:text-white"
              >
                <span className="material-symbols-outlined text-[20px]">logout</span>
                <span className="text-sm font-medium">{t("nav.logout")}</span>
              </button>

              {/* What the website footer holds (members don't get a footer on phones) */}
              <div className="mt-3 border-t border-white/10 px-3 pt-4">
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-white/50">
                  {[
                    ["/about", t("footer.about")],
                    ["/support", t("footer.support")],
                    ["/safety-center", t("footer.safetyCenter")],
                    ...(BLOG_ENABLED ? [["/blog", t("footer.blog")]] : []),
                    ["/shop", t("footer.shop")],
                    ["/cookie-settings", t("footer.cookieSettings")],
                    ["/terms", t("footer.terms")],
                    ["/privacy", t("footer.privacy")],
                  ].map(([href, label]) => (
                    <Link key={href} href={href} onClick={() => setMobileMenuOpen(false)} className="inline-flex min-h-9 items-center hover:text-white">
                      {label}
                    </Link>
                  ))}
                </div>
                {APP_LANGUAGE_PICKER_ENABLED ? (
                <div className="mt-2 flex items-center justify-between gap-3">
                  <label htmlFor="menu-language" className="text-xs font-semibold uppercase tracking-wide text-white/40">
                    {t("footer.language")}
                  </label>
                  <select
                    id="menu-language"
                    value={language}
                    onChange={(event) => setLanguage(event.target.value as AppLanguage)}
                    className="min-h-10 rounded-lg border border-white/10 bg-white/[0.04] px-3 text-sm text-white/80 outline-none"
                  >
                    {languageOptions.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </div>
                ) : null}
                <p className="mt-2 text-xs text-white/30">{t("footer.rights")}</p>
              </div>
            </div>
          </>
        ) : null}

        {/* Same font on every page: inside Messages (font-sans) the labels came out wider and were cut ("Messag..."). */}
        {hideMobileTabBar ? null : (
        <nav data-mobile-tabbar className="fixed inset-x-0 bottom-0 z-[60] border-t border-white/10 bg-[#0A0A0A]/96 px-2 pb-[calc(env(safe-area-inset-bottom)+8px)] pt-2 backdrop-blur-md md:hidden" style={{ fontFamily: "Arial, Helvetica, sans-serif" }}>
          <div className="mx-auto grid max-w-[520px] grid-cols-6 gap-0.5 min-[400px]:gap-1">
            {tabs.map((tab) => {
              const active = activeTab === tab.href;
              const showMessagesBadge = tab.href === "/messages" && !unreadMessagesLoading && unreadMessageThreads > 0;
              return (
                <Link
                  key={`mobile-${tab.href}`}
                  href={tab.href}
                  className={cx(
                    "relative flex min-h-[60px] flex-col items-center justify-center gap-[3px] rounded-2xl px-0 py-2 transition-colors active:scale-95 min-[400px]:px-1",
                    active ? "bg-cyan-300/12 text-white" : "text-gray-400 hover:text-white"
                  )}
                >
                  <span className={cx("material-symbols-outlined text-[22px]", active ? "text-[#22d3ee]" : "")}>{tab.icon}</span>
                  <span className={cx("max-w-full truncate text-[10px] leading-none font-medium tracking-[-0.01em] min-[400px]:text-[11px] min-[400px]:tracking-normal", active ? "text-white" : "text-gray-400")}>{tab.label}</span>
                  {showMessagesBadge ? (
                    <span className="absolute right-1.5 top-1.5 rounded-full bg-gradient-to-r from-[#00F5FF] to-[#FF00FF] px-1.5 py-[1px] text-[9px] font-black text-black">
                      {unreadMessageThreads > 99 ? "99+" : unreadMessageThreads}
                    </span>
                  ) : null}
                  {/* No grey placeholder pill while the count loads (on phones it read as a broken badge on every page). */}
                  {active ? <span className="absolute inset-x-3 top-0 h-[2px] rounded-full bg-[#22d3ee]" /> : null}
                </Link>
              );
            })}
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className={cx(
                "relative flex min-h-[60px] flex-col items-center justify-center gap-[3px] rounded-2xl px-0 py-2 transition-colors active:scale-95 min-[400px]:px-1",
                myProfileActive ? "bg-cyan-300/12 text-white" : "text-gray-400 hover:text-white"
              )}
            >
              <span className={cx("material-symbols-outlined text-[22px]", myProfileActive ? "text-[#22d3ee]" : "")}>person</span>
              <span className={cx("max-w-full truncate text-[10px] leading-none font-medium tracking-[-0.01em] min-[400px]:text-[11px] min-[400px]:tracking-normal", myProfileActive ? "text-white" : "text-gray-400")}>{t("nav.mySpace")}</span>
              {unreadNotifications > 0 ? (
                <span className="absolute right-1.5 top-1.5 rounded-full bg-gradient-to-r from-[#00F5FF] to-[#FF00FF] px-1.5 py-[1px] text-[9px] font-black text-black" aria-label={`${unreadNotifications} unread notifications`}>
                  {unreadNotifications > 99 ? "99+" : unreadNotifications}
                </span>
              ) : null}
              {myProfileActive ? <span className="absolute inset-x-3 top-0 h-[2px] rounded-full bg-[#22d3ee]" /> : null}
            </button>
          </div>
        </nav>
        )}
      </>
    ) : null}
    </>
  );
}
