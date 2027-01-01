const path = require("path");

// Sent with every page. The content policy only holds rules that can't block anything the app loads.
// A full one (script-src, connect-src, img-src, ...) would have to list both Supabase projects, Cloudflare Stream,
// the maps, Stripe and Google Fonts, and be tried on staging first.
const securityHeaders = [
  // Other sites can't put ConXion in a frame and trick people into clicking (old and new way of saying it).
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  {
    key: "Content-Security-Policy",
    value: "frame-ancestors 'self'; object-src 'none'; base-uri 'self'; form-action 'self'",
  },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(self)" },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Page titles and link-preview tags go in the <head> for every visitor, not streamed in later: previews made
  // on the phone (WhatsApp on iPhone, Telegram, Instagram) don't say they're crawlers and read only the <head>.
  htmlLimitedBots: /.*/,
  async headers() {
    return [{ source: "/(.*)", headers: securityHeaders }];
  },
  turbopack: {
    root: path.resolve(__dirname),
  },
  // The generated event cover reads its fonts from disk; make sure Vercel ships them.
  outputFileTracingIncludes: {
    "/api/events/[id]/cover/[v]": ["./lib/fonts/**/*"],
  },
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "qmntpjlxfvyhktbveojo.supabase.co",
        pathname: "/storage/v1/object/public/**",
      },
      {
        // production Supabase storage (event flyers, avatars)
        protocol: "https",
        hostname: "xhmivpzjbtbsylveaqhz.supabase.co",
        pathname: "/storage/v1/object/public/**",
      },
      {
        protocol: "https",
        hostname: "i.pravatar.cc",
        pathname: "/**",
      },
      {
        protocol: "https",
        hostname: "images.unsplash.com",
        pathname: "/**",
      },
      {
        protocol: "https",
        hostname: "lh3.googleusercontent.com",
        pathname: "/**",
      },
    ],
  },
};

module.exports = nextConfig;
