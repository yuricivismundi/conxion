// app/layout.tsx
import Link from "next/link";
import BetaFeedbackButton from "@/components/feedback/BetaFeedbackButton";
import KeyboardViewportWatcher from "@/components/KeyboardViewportWatcher";
import SuspensionGuard from "@/components/SuspensionGuard";
import type { Metadata, Viewport } from "next";
import "./globals.css";
import AppFooter from "@/components/AppFooter";
import { AppLanguageProvider } from "@/components/AppLanguageProvider";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { OfflineBanner } from "@/components/OfflineBanner";
import PwaInstallBanner from "@/components/PwaInstallBanner";
import IosInstallBanner from "@/components/IosInstallBanner";
import ServiceWorkerRegistrar from "@/components/ServiceWorkerRegistrar";
import { ToastProvider } from "@/components/Toast";
import { readPublicAppUrl } from "@/lib/public-app-url";
import TourShellLoader from "@/components/tour/TourShellLoader";
import NativeAppBridge from "@/components/native/NativeAppBridge";
import { landingRedirectScript } from "@/lib/landing-redirect";

const appUrl = readPublicAppUrl();

// iPhone screens in CSS points: [width, height, pixel ratio]. Newest first.
const IOS_SPLASH_SCREENS: Array<[number, number, number]> = [
  [440, 956, 3], // 16 Pro Max, 17 Pro Max
  [402, 874, 3], // 16 Pro, 17, 17 Pro
  [420, 912, 3], // Air
  [430, 932, 3], // 14 Pro Max, 15 Plus / Pro Max, 16 Plus
  [393, 852, 3], // 14 Pro, 15, 15 Pro, 16
  [428, 926, 3], // 12 / 13 Pro Max, 14 Plus
  [390, 844, 3], // 12, 13, 14, 16e
  [375, 812, 3], // X, XS, 11 Pro, 12 / 13 mini
  [414, 896, 3], // XS Max, 11 Pro Max
  [414, 896, 2], // XR, 11
  [414, 736, 3], // 8 Plus
  [375, 667, 2], // 8, SE
];

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  viewportFit: "cover",
  themeColor: "#0A0A0A",
};


export const metadata: Metadata = {
  metadataBase: new URL(appUrl),
  title: "ConXion — Dance Networking",
  description: "Your dance profile, events, trips and hosting, in one app. Find dancers, socials and hosts when you travel, and share your Dance Page.",
  icons: {
    icon: "/branding/CONXION-2-favicon.png?v=17",
    shortcut: "/branding/CONXION-2-favicon.png?v=17",
    apple: "/branding/CONXION-2-favicon.png?v=17",
  },
  manifest: "/manifest.json",
  // Home-screen app on iPhone: a dark ConXion launch screen instead of a white flash while the page loads.
  // iOS only uses an image whose size matches the phone exactly (public/splash, one per screen size).
  appleWebApp: {
    capable: true,
    title: "ConXion",
    startupImage: IOS_SPLASH_SCREENS.map(([width, height, ratio]) => ({
      url: `/splash/apple-splash-${width * ratio}x${height * ratio}.png`,
      media: `(device-width: ${width}px) and (device-height: ${height}px) and (-webkit-device-pixel-ratio: ${ratio}) and (orientation: portrait)`,
    })),
  },
  openGraph: {
    siteName: "ConXion",
    title: "ConXion — Dance Networking",
    description: "Your dance profile, events, trips and hosting, in one app. Find dancers, socials and hosts when you travel, and share your Dance Page.",
    // Replace with a proper 1200×630 social share image when available
    images: [
      {
        url: "/branding/CONXION-2.png",
        width: 1200,
        height: 630,
        alt: "ConXion — Dance Networking",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "ConXion — Dance Networking",
    description: "Your dance profile, events, trips and hosting, in one app. Find dancers, socials and hosts when you travel, and share your Dance Page.",
    images: ["/branding/CONXION-2.png"],
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <meta name="color-scheme" content="dark" />
        <script id="cx-landing-auth-redirect" dangerouslySetInnerHTML={{ __html: landingRedirectScript }} />
        {process.env.VERCEL ? (
          <>
            {/* Vercel Web Analytics (page views, no cookies). Turn it on in Vercel → Analytics. */}
            <script
              dangerouslySetInnerHTML={{
                __html: "window.va = window.va || function () { (window.vaq = window.vaq || []).push(arguments); };",
              }}
            />
            <script defer src="/_vercel/insights/script.js" />
          </>
        ) : null}
      </head>
      <body className="pb-24 md:pb-0">
        <AppLanguageProvider>
          <a
            href="#main-content"
            className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[9999] focus:rounded-lg focus:bg-white focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-black focus:shadow-lg"
          >
            Skip to main content
          </a>
          <ToastProvider>
            <TourShellLoader>
              <ErrorBoundary>
                {children}
                <AppFooter />
                <OfflineBanner />
                <PwaInstallBanner />
                <IosInstallBanner />
                <BetaFeedbackButton />
                <ServiceWorkerRegistrar />
                <KeyboardViewportWatcher />
                <SuspensionGuard />
                <NativeAppBridge />
              </ErrorBoundary>
            </TourShellLoader>
          </ToastProvider>
        </AppLanguageProvider>
        {/* The app renders in the browser, so the raw page had no name or legal links. Visitors and checkers
            without JavaScript (Google's brand verification reads the home page for a privacy link) get these. */}
        <noscript>
          <footer style={{ padding: "24px 16px", color: "#a1a1aa", fontSize: 14 }}>
            <p>ConXion: dance networking, events, trips and hosting.</p>
            <p>
              <Link href="/privacy" style={{ color: "#67e8f9" }}>Privacy policy</Link>
              {" · "}
              <Link href="/terms" style={{ color: "#67e8f9" }}>Terms of service</Link>
              {" · "}
              <Link href="/events" style={{ color: "#67e8f9" }}>Events</Link>
            </p>
          </footer>
        </noscript>
      </body>
    </html>
  );
}
