"use client";

import { useSyncExternalStore } from "react";

/**
 * True inside the ConXion iPhone/Android app (the web app wrapped with Capacitor).
 * The wrapper adds "ConXionApp" to the user agent (capacitor.config: appendUserAgent) and
 * exposes window.Capacitor. Always false on the server and in normal browsers.
 *
 * Why it matters: Apple only allows digital purchases (Plus, paid verification) through
 * in-app purchase, so the app hides Stripe checkout and links to it (guideline 3.1.1).
 */
export const NATIVE_APP_USER_AGENT_MARKER = "ConXionApp";

type CapacitorGlobal = { isNativePlatform?: () => boolean };

export function isNativeApp() {
  if (typeof window === "undefined") return false;
  const capacitor = (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
  if (capacitor?.isNativePlatform?.()) return true;
  return typeof navigator !== "undefined" && navigator.userAgent.includes(NATIVE_APP_USER_AGENT_MARKER);
}

const noSubscription = () => () => {};

/** Hook form: false during server render and hydration, then the real value (it never changes). */
export function useIsNativeApp() {
  return useSyncExternalStore(noSubscription, isNativeApp, () => false);
}

/** Apple devices (iPhone, iPad, Mac): used to show the Apple logo glyph on the Sign in with Apple button. */
export function isAppleDevice() {
  if (typeof navigator === "undefined") return false;
  return /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent);
}
