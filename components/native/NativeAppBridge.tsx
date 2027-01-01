"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { isNativeApp } from "@/lib/native-app";
import { nativeSignOut } from "@/lib/native/auth";
import { disablePushForThisPhone, enablePushForSignedInMember, initPushListeners } from "@/lib/native/push";
import { supabase } from "@/lib/supabase/client";

/** Hosts whose links open inside the app (the rest open in an in-app Safari sheet). */
const APP_HOSTS = new Set(["conxion.social", "www.conxion.social", "staging.conxion.social"]);

function appPathFromUrl(raw: string) {
  try {
    const url = new URL(raw);
    if (url.protocol === "social.conxion.app:") {
      // Custom scheme: social.conxion.app://events/123 → /events/123
      return `/${url.host}${url.pathname}${url.search}${url.hash}`.replace(/\/{2,}/g, "/");
    }
    if ((url.protocol === "https:" || url.protocol === "http:") && (APP_HOSTS.has(url.host) || url.host === window.location.host)) {
      return `${url.pathname}${url.search}${url.hash}` || "/";
    }
  } catch {
    /* not a URL */
  }
  return null;
}

/**
 * Native parts of the iPhone app. Renders nothing; does nothing in browsers.
 * - hides the launch screen once the first page is drawn, light status bar text on the dark app
 * - conxion.social links (Universal Links) and notification taps open the right screen
 * - links to other sites open in an in-app Safari sheet; navigator.share uses the iOS share sheet
 * - push notifications: asks once after sign-in, stops on sign-out
 */
export default function NativeAppBridge() {
  const router = useRouter();

  useEffect(() => {
    if (!isNativeApp()) return;
    let cancelled = false;
    const cleanups: Array<() => void> = [];
    const openPath = (path: string) => router.push(path);

    void (async () => {
      const [{ SplashScreen }, { StatusBar, Style }, { App }, { Browser }, { Share }] = await Promise.all([
        import("@capacitor/splash-screen"),
        import("@capacitor/status-bar"),
        import("@capacitor/app"),
        import("@capacitor/browser"),
        import("@capacitor/share"),
      ]);
      if (cancelled) return;

      await StatusBar.setStyle({ style: Style.Dark }).catch(() => undefined);
      await SplashScreen.hide({ fadeOutDuration: 200 }).catch(() => undefined);

      // iOS share sheet for every "Share" button that uses navigator.share.
      const nativeShare = async (data?: ShareData) => {
        try {
          await Share.share({ title: data?.title, text: data?.text, url: data?.url, dialogTitle: data?.title });
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          if (/cancel/i.test(message)) throw new DOMException("Share canceled", "AbortError");
          throw err;
        }
      };
      try {
        Object.defineProperty(navigator, "share", { configurable: true, value: nativeShare });
        Object.defineProperty(navigator, "canShare", { configurable: true, value: () => true });
      } catch {
        /* keep the web version */
      }

      // Links to other sites: in-app Safari sheet instead of leaving the app.
      const onClick = (event: MouseEvent) => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey) return;
        const anchor = (event.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
        if (!anchor) return;
        const href = anchor.href;
        if (!/^https?:/i.test(href)) return; // mailto:, tel:, sms: keep their system handling
        const inside = appPathFromUrl(href);
        if (inside !== null) {
          if (anchor.target === "_blank") {
            event.preventDefault();
            router.push(inside);
          }
          return;
        }
        event.preventDefault();
        void Browser.open({ url: href, presentationStyle: "popover" });
      };
      document.addEventListener("click", onClick, true);
      cleanups.push(() => document.removeEventListener("click", onClick, true));

      // Universal Links / custom scheme while the app is running or starting.
      const urlListener = await App.addListener("appUrlOpen", ({ url }) => {
        const path = appPathFromUrl(url);
        if (path) router.push(path);
      });
      cleanups.push(() => void urlListener.remove());

      await initPushListeners(openPath).catch(() => undefined);
      const { data: sessionData } = await supabase.auth.getSession();
      if (!cancelled && sessionData.session) void enablePushForSignedInMember().catch(() => undefined);
    })();

    const { data: authSub } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_IN") void enablePushForSignedInMember().catch(() => undefined);
      if (event === "SIGNED_OUT") {
        void disablePushForThisPhone();
        void nativeSignOut();
      }
    });
    cleanups.push(() => authSub.subscription.unsubscribe());

    return () => {
      cancelled = true;
      cleanups.forEach((fn) => fn());
    };
  }, [router]);

  return null;
}
