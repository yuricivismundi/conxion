import type { Metadata } from "next";
import { headers } from "next/headers";
import localFont from "next/font/local";
import Image from "next/image";
import Link from "next/link";
import { preload } from "react-dom";
import { BLOG_ENABLED } from "@/content/blog/posts";
import { groupTonightByCity, visitorCityFirst } from "@/lib/events/tonight";
import { loadUpcomingEvents } from "@/lib/events/tonight-server";
import { absolutePublicAppUrl, readPublicAppUrl } from "@/lib/public-app-url";
import { getT, isSupportedLocale, resolveLocale, type Locale } from "@/lib/i18n/landing";
import LanguageSwitcher from "@/components/LanguageSwitcher";
import DancePageShowcase from "@/components/landing/DancePageShowcase";
import TonightHero from "@/components/landing/TonightHero";
import { EARLY_ACCESS_ENABLED } from "@/lib/billing/early-access";

export const dynamic = "force-dynamic";

// Archivo, wide and heavy like the ConXion logo. One weight, headlines only (25 KB, all landing languages).
const displayFont = localFont({
  src: "./fonts/archivo-expanded-800.woff2",
  weight: "800",
  display: "swap",
  variable: "--font-landing-display",
});

const appUrl = readPublicAppUrl();
const logoUrl = absolutePublicAppUrl("/branding/CONXION-2-tight.png?v=14");
export const metadata: Metadata = {
  title: "ConXion | Global Dance Community Platform",
  description:
    "Discover dancers, coordinate trips, and grow your dance journey through trusted global community connections.",
  openGraph: {
    title: "ConXion | Global Dance Community Platform",
    description:
      "Discover dancers, coordinate trips, and grow your dance journey through trusted global community connections.",
    url: appUrl,
    type: "website",
    images: [
      {
        url: logoUrl,
        width: 1200,
        height: 600,
        alt: "ConXion logo",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "ConXion | Global Dance Community Platform",
    description:
      "Discover dancers, coordinate trips, and grow your dance journey through trusted global community connections.",
    images: [logoUrl],
  },
};

// The phone's own font: nothing to download, and it looks native on iPhone and Android.
const BODY_FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
const DISPLAY = { fontFamily: "var(--font-landing-display), system-ui, sans-serif", fontWeight: 800 } as const;

const FOOTER_LINKS = [
  { href: "/about", label: "About" },
  ...(BLOG_ENABLED ? [{ href: "/blog", label: "Blog" }] : []),
  { href: "/safety-center", label: "Safety" },
  { href: "/support", label: "Support" },
  { href: "/privacy", label: "Privacy" },
  { href: "/terms", label: "Terms" },
  { href: "/cookie-settings", label: "Cookies" },
];

/** Vercel sends city names URL-encoded ("M%C3%A1laga"). */
function decodeHeader(value: string | null) {
  try {
    return value ? decodeURIComponent(value) : null;
  } catch {
    return null;
  }
}

type PageProps = {
  searchParams?: Promise<{ lang?: string | string[] }>;
};

export default async function LandingPage(props: PageProps) {
  const sp = (await props.searchParams) ?? {};
  const hdrs = await headers();
  const cookieLang = (() => {
    const cookie = hdrs.get("cookie") ?? "";
    const match = /(?:^|;\s*)cx_lang=([^;]+)/.exec(cookie);
    return match ? decodeURIComponent(match[1]) : null;
  })();
  const langParam = Array.isArray(sp.lang) ? sp.lang[0] : sp.lang;
  const locale: Locale = isSupportedLocale(langParam)
    ? langParam
    : isSupportedLocale(cookieLang)
      ? cookieLang
      : resolveLocale(undefined, hdrs.get("accept-language"));
  const t = getT(locale);
  preload("/images/landing/hero-dance.webp", { as: "image", fetchPriority: "high" });

  const cities = visitorCityFirst(groupTonightByCity(await loadUpcomingEvents(), { locale }), {
    // Vercel's guess from the visitor's address. Used for this page view only, never stored.
    city: decodeHeader(hdrs.get("x-vercel-ip-city")),
    countryCode: hdrs.get("x-vercel-ip-country"),
  });
  const nextEvent = cities[0]?.events[0];

  return (
    <div className={`landing-root ${displayFont.variable} bg-[#0A0A0A] text-[#E0E0E0]`} style={{ fontFamily: BODY_FONT }}>
      <noscript>
        <style>{`.landing-root{opacity:1!important}`}</style>
      </noscript>
      <style>{`
        .landing-root {
          opacity: 1;
          transition: opacity 120ms ease-out;
        }

        html[data-cx-landing-redirecting="1"] .landing-root {
          opacity: 0;
        }

        html[data-cx-landing-ready="1"] .landing-root {
          opacity: 1;
        }
      `}</style>

      <header className="absolute inset-x-0 top-0 z-50 min-[900px]:w-[56vw]">
        <nav className="flex h-20 w-full items-center justify-between px-4 min-[600px]:px-8 min-[900px]:px-[clamp(2rem,5vw,6rem)]">
          <Link href="/" className="flex items-center" aria-label="ConXion landing">
            <div className="relative h-10 w-36 min-[360px]:w-40 sm:h-12 sm:w-48">
              <Image src="/branding/CONXION-3-tight.png" alt="ConXion" fill sizes="192px" className="object-contain object-left" priority />
            </div>
          </Link>
          <Link
            href="/auth?mode=login"
            className="whitespace-nowrap rounded-full bg-white px-4 py-2.5 text-sm font-bold text-black transition hover:bg-white/90 min-[360px]:px-5"
          >
            {t.nav_login}
          </Link>
        </nav>
      </header>

      <main>
        <TonightHero
          cities={cities}
          title={t.tonight_h1}
          intro={t.hero_sub}
          chooseCity={t.tonight_choose}
          allEvents={t.events_cta}
          cta={t.hero_cta_join}
          micro={t.hero_micro}
        />

        <DancePageShowcase
          title={t.why_page_t}
          body={t.why_page_d}
          cta={t.why_page_cta}
          name={t.why_page_name}
          event={
            nextEvent
              ? { title: nextEvent.title, date: [nextEvent.day, nextEvent.time].filter(Boolean).join(", "), place: nextEvent.venue || cities[0].city }
              : null
          }
        />

        <section className="px-4 py-20 min-[600px]:px-8" id="why">
          <div className="mx-auto grid w-full max-w-5xl gap-12 md:grid-cols-2 md:gap-16">
            {[
              { title: t.why_travel_t, body: t.why_travel_d },
              { title: t.why_host_t, body: t.why_host_d },
            ].map((item) => (
              <div key={item.title}>
                <h2 className="text-2xl leading-tight tracking-[-0.03em] text-white md:text-3xl" style={DISPLAY}>
                  {item.title}
                </h2>
                <p className="mt-3 max-w-md text-base leading-relaxed text-white/70">{item.body}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="px-4 pb-28 pt-16 min-[600px]:px-8">
          <div className="mx-auto w-full max-w-5xl">
            <h2 className="text-[clamp(2.25rem,8.5vw,5.5rem)] leading-[0.95] tracking-[-0.04em] text-white" style={DISPLAY}>
              {t.hero_h1_top}
              <br />
              {t.hero_h1_accent}
            </h2>
            <Link
              href="/auth"
              className="mt-10 inline-flex min-h-[3.25rem] items-center rounded-full bg-white px-9 text-lg font-extrabold text-black transition hover:bg-white/90"
            >
              {t.final_cta}
            </Link>
            {EARLY_ACCESS_ENABLED ? <p className="mt-4 text-sm text-white/60">{t.hero_early_access}</p> : null}
          </div>
        </section>
      </main>

      <footer className="border-t border-white/10 px-4 py-10 text-sm text-white/60 min-[600px]:px-8">
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
          <nav className="flex flex-wrap gap-x-6 gap-y-3" aria-label="Footer">
            {FOOTER_LINKS.map((link) => (
              <Link key={link.href} href={link.href} className="transition hover:text-white">
                {link.label}
              </Link>
            ))}
          </nav>
          <div className="flex items-center gap-5">
            <LanguageSwitcher current={locale} />
            <p>© {new Date().getFullYear()} ConXion</p>
          </div>
        </div>
      </footer>
    </div>
  );
}
