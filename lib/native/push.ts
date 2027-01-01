"use client";

import { supabase } from "@/lib/supabase/client";

/**
 * Push notifications in the iPhone app: ask once after sign-in, send the phone's token to the server,
 * and open the right screen when a notification is tapped. Only used inside the app (NativeAppBridge).
 */

const ASKED_KEY = "cx_push_permission_asked_v1";
const TOKEN_KEY = "cx_push_token_v1";

type PushModule = typeof import("@capacitor/push-notifications");
let listenersReady: Promise<void> | null = null;
let onOpenPath: ((path: string) => void) | null = null;

function readStored(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStored(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* storage blocked */
  }
}

async function appVersion() {
  try {
    const { App } = await import("@capacitor/app");
    const info = await App.getInfo();
    return `${info.version} (${info.build})`;
  } catch {
    return null;
  }
}

async function sendTokenToServer(token: string) {
  const { data } = await supabase.auth.getSession();
  const accessToken = data.session?.access_token;
  if (!accessToken) return;
  const res = await fetch("/api/push/devices", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${accessToken}` },
    body: JSON.stringify({ token, platform: "ios", appVersion: await appVersion() }),
  });
  if (res.ok) writeStored(TOKEN_KEY, token);
}

function setupListeners(mod: PushModule) {
  if (!listenersReady) {
    const { PushNotifications } = mod;
    listenersReady = Promise.all([
      PushNotifications.addListener("registration", (token) => {
        void sendTokenToServer(token.value);
      }),
      PushNotifications.addListener("registrationError", () => {
        /* no token (simulator or push turned off): nothing to do */
      }),
      PushNotifications.addListener("pushNotificationActionPerformed", (action) => {
        const url = (action.notification.data as { url?: unknown } | undefined)?.url;
        if (typeof url === "string" && url.startsWith("/") && !url.startsWith("//")) onOpenPath?.(url);
      }),
    ]).then(() => undefined);
  }
  return listenersReady;
}

/** Call once the app is open. `openPath` navigates inside the app when a notification is tapped. */
export async function initPushListeners(openPath: (path: string) => void) {
  onOpenPath = openPath;
  const mod = await import("@capacitor/push-notifications");
  await setupListeners(mod);
}

/**
 * Signed in: ask for permission the first time (iOS shows its own prompt once), then register so the
 * server gets this phone's token. Later launches re-register quietly to keep the token fresh.
 */
export async function enablePushForSignedInMember() {
  const mod = await import("@capacitor/push-notifications");
  await setupListeners(mod);
  const { PushNotifications } = mod;
  let status = await PushNotifications.checkPermissions();
  if (status.receive === "prompt" || status.receive === "prompt-with-rationale") {
    if (readStored(ASKED_KEY)) return;
    writeStored(ASKED_KEY, "1");
    status = await PushNotifications.requestPermissions();
  }
  if (status.receive !== "granted") return;
  await PushNotifications.register();
}

/** Signed out: this phone stops getting that member's notifications. */
export async function disablePushForThisPhone() {
  const token = readStored(TOKEN_KEY);
  writeStored(TOKEN_KEY, null);
  if (!token) return;
  await fetch("/api/push/devices", {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token }),
  }).catch(() => undefined);
  try {
    const { PushNotifications } = await import("@capacitor/push-notifications");
    await PushNotifications.removeAllDeliveredNotifications();
  } catch {
    /* nothing to clear */
  }
}
