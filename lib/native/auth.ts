"use client";

import { supabase } from "@/lib/supabase/client";

/**
 * Google and Apple sign-in inside the iPhone app. Google blocks its sign-in page inside app web views,
 * so the app shows the native Google / Apple sheet and hands the ID token to Supabase.
 *
 * Env (Vercel, public):
 *   NEXT_PUBLIC_GOOGLE_IOS_CLIENT_ID  iOS OAuth client (Google Cloud → Credentials → iOS, bundle social.conxion.app)
 *   NEXT_PUBLIC_GOOGLE_WEB_CLIENT_ID  the Web client already used by Supabase's Google provider
 * Supabase → Auth → Google: add both client IDs (web first). Apple: add social.conxion.app after the Services ID.
 */

const GOOGLE_IOS_CLIENT_ID = process.env.NEXT_PUBLIC_GOOGLE_IOS_CLIENT_ID?.trim() ?? "";
const GOOGLE_WEB_CLIENT_ID = process.env.NEXT_PUBLIC_GOOGLE_WEB_CLIENT_ID?.trim() ?? "";

/** The app can show its own Google button only once the iOS client ID is set. */
export const NATIVE_GOOGLE_SIGN_IN_READY = GOOGLE_IOS_CLIENT_ID.length > 0;

export type NativeSignInResult = { ok: true } | { ok: false; cancelled: boolean; message: string };

type SocialLoginModule = typeof import("@capgo/capacitor-social-login");
let pluginPromise: Promise<SocialLoginModule["SocialLogin"]> | null = null;

function loadPlugin() {
  if (!pluginPromise) {
    pluginPromise = import("@capgo/capacitor-social-login").then(async ({ SocialLogin }) => {
      await SocialLogin.initialize({
        ...(GOOGLE_IOS_CLIENT_ID
          ? {
              google: {
                iOSClientId: GOOGLE_IOS_CLIENT_ID,
                ...(GOOGLE_WEB_CLIENT_ID ? { iOSServerClientId: GOOGLE_WEB_CLIENT_ID } : {}),
                mode: "online" as const,
              },
            }
          : {}),
        apple: { clientId: "social.conxion.app" },
      });
      return SocialLogin;
    });
    pluginPromise.catch(() => {
      pluginPromise = null;
    });
  }
  return pluginPromise;
}

function randomNonce() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function sha256Hex(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function isCancel(err: unknown) {
  const text = `${(err as { code?: unknown })?.code ?? ""} ${err instanceof Error ? err.message : String(err ?? "")}`.toLowerCase();
  return /cancel|1001|-5\b|user closed|dismiss/.test(text);
}

/**
 * Shows the native sheet and signs in to Supabase. The nonce ties the token to this sign-in:
 * the sheet gets its SHA-256, Supabase gets the original and checks they match.
 */
export async function nativeSignIn(provider: "google" | "apple"): Promise<NativeSignInResult> {
  if (provider === "google" && !NATIVE_GOOGLE_SIGN_IN_READY) {
    return { ok: false, cancelled: false, message: "Google sign-in isn't set up in the app yet. Use your email instead." };
  }
  try {
    const SocialLogin = await loadPlugin();
    const rawNonce = randomNonce();
    const hashedNonce = await sha256Hex(rawNonce);
    const res =
      provider === "google"
        ? await SocialLogin.login({ provider: "google", options: { scopes: ["email", "profile"], nonce: hashedNonce } })
        : await SocialLogin.login({ provider: "apple", options: { scopes: ["email", "name"], nonce: hashedNonce } });

    const result = res.result as { idToken?: string | null; profile?: { givenName?: string | null; familyName?: string | null } | null };
    const idToken = result?.idToken ?? null;
    if (!idToken) return { ok: false, cancelled: false, message: "Sign-in didn't finish. Please try again." };

    const { error } = await supabase.auth.signInWithIdToken({ provider, token: idToken, nonce: rawNonce });
    if (error) return { ok: false, cancelled: false, message: error.message };

    // Apple shares the name only the first time: keep it for the profile form.
    const given = result.profile?.givenName?.trim() ?? "";
    const family = result.profile?.familyName?.trim() ?? "";
    const fullName = [given, family].filter(Boolean).join(" ");
    if (provider === "apple" && fullName) {
      await supabase.auth.updateUser({ data: { full_name: fullName } }).catch(() => undefined);
    }
    return { ok: true };
  } catch (err) {
    if (isCancel(err)) return { ok: false, cancelled: true, message: "" };
    return { ok: false, cancelled: false, message: err instanceof Error ? err.message : "Sign-in failed. Please try again." };
  }
}

/** Forget the Google/Apple session on this phone too (the next sign-in shows the account picker). */
export async function nativeSignOut() {
  try {
    const SocialLogin = await loadPlugin();
    await Promise.allSettled([
      NATIVE_GOOGLE_SIGN_IN_READY ? SocialLogin.logout({ provider: "google" }) : Promise.resolve(),
    ]);
  } catch {
    /* nothing to sign out of */
  }
}
