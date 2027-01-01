import type { CapacitorConfig } from "@capacitor/cli";

/**
 * ConXion iPhone app (Capacitor 9).
 *
 * The app opens the live site inside a native shell, so web changes reach the app without an App Store
 * update. Native parts: push notifications, Sign in with Apple / Google sheets, share sheet, links that
 * open in Safari, Universal Links (conxion.social links open the app) and an offline screen.
 *
 * Production build (App Store):   npx cap sync ios
 * Staging build (test on phone):  CAP_SERVER_URL=https://staging.conxion.social npx cap sync ios
 *
 * Full steps: docs/ios-app.md
 */
const serverUrl = (process.env.CAP_SERVER_URL || "https://conxion.social").replace(/\/+$/, "");
const serverHost = new URL(serverUrl).host;

const config: CapacitorConfig = {
  appId: "social.conxion.app",
  appName: "ConXion",
  // Only the offline screen lives in the app; everything else comes from the site.
  webDir: "mobile/www",
  // The web app checks for this to hide web-only payments and show app-only sign-in (lib/native-app.ts).
  appendUserAgent: "ConXionApp",
  backgroundColor: "#0A0A0A",
  server: {
    url: serverUrl,
    errorPath: "offline.html",
    // Pages of these hosts stay inside the app; every other link opens in Safari.
    allowNavigation: Array.from(new Set([serverHost, "conxion.social", "www.conxion.social", "staging.conxion.social"])),
  },
  ios: {
    // The site already pads for the notch and home bar (viewport-fit=cover + safe-area insets).
    contentInset: "never",
    preferredContentMode: "mobile",
    backgroundColor: "#0A0A0A",
  },
  plugins: {
    SplashScreen: {
      // Hidden by the site once the first screen is drawn (components/native/NativeAppBridge.tsx).
      launchAutoHide: false,
      launchShowDuration: 0,
      backgroundColor: "#0A0A0A",
      showSpinner: false,
    },
    PushNotifications: {
      presentationOptions: ["badge", "sound", "alert"],
    },
    SocialLogin: {
      // Only Google and Apple: no Facebook SDK in the app.
      providers: { google: true, apple: true, facebook: false, twitter: false },
      logLevel: 1,
    },
  },
};

export default config;
