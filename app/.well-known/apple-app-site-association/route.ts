/**
 * Universal Links: tells iPhones that conxion.social links may open in the ConXion app
 * (entitlement applinks:conxion.social in the iOS project). Needs APPLE_TEAM_ID in Vercel.
 * Apple fetches this through its CDN; it must be JSON at this exact path, without redirects.
 */
export const dynamic = "force-static";

export function GET() {
  const teamId = process.env.APPLE_TEAM_ID?.trim();
  const bundleId = process.env.APNS_BUNDLE_ID?.trim() || "social.conxion.app";
  if (!teamId) return new Response("Not found", { status: 404 });
  const appId = `${teamId}.${bundleId}`;
  const body = {
    applinks: {
      details: [
        {
          appIDs: [appId],
          components: [
            { "/": "/api/*", exclude: true },
            { "/": "/_next/*", exclude: true },
            { "/": "/auth/callback*", exclude: true },
            { "/": "/.well-known/*", exclude: true },
            { "/": "/*" },
          ],
        },
      ],
    },
    webcredentials: { apps: [appId] },
  };
  return Response.json(body, { headers: { "cache-control": "public, max-age=3600" } });
}
