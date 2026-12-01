// Signed-in members who open the home page go straight to Events instead of the marketing landing.
// Runs from the root layout's <head>: a script inside the page itself never runs, because the page
// streams in behind a loading boundary and browsers don't execute scripts in streamed content.

const supabaseProjectRef = (() => {
  try {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    if (!url) return "";
    return new URL(url).hostname.split(".")[0] ?? "";
  } catch {
    return "";
  }
})();
const authStorageKeys = [supabaseProjectRef ? `sb-${supabaseProjectRef}-auth-token` : "", "supabase.auth.token"].filter(Boolean);
export const landingRedirectScript = `
(() => {
  if (window.location.pathname !== "/") return;
  const keys = ${JSON.stringify(authStorageKeys)};
  const hasSession = (storage) => {
    if (!storage) return false;
    return keys.some((key) => {
      const raw = storage.getItem(key);
      if (!raw) return false;
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return parsed.some((entry) => entry && typeof entry === "object" && (entry.access_token || entry.refresh_token));
        }
        if (parsed && typeof parsed === "object") {
          return Boolean(
            parsed.access_token ||
            parsed.refresh_token ||
            parsed.currentSession?.access_token ||
            parsed.session?.access_token ||
            parsed.user?.id
          );
        }
      } catch {}
      return raw.length > 16;
    });
  };

  try {
    if (hasSession(window.localStorage) || hasSession(window.sessionStorage)) {
      document.documentElement.dataset.cxLandingRedirecting = "1";
      window.location.replace("/events");
      return;
    }
  } catch {}

  document.documentElement.dataset.cxLandingReady = "1";
})();

// Failsafe: ensure landing page is visible after 500ms even if the script above fails
setTimeout(() => {
  if (!document.documentElement.dataset.cxLandingReady && !document.documentElement.dataset.cxLandingRedirecting) {
    document.documentElement.dataset.cxLandingReady = "1";
  }
}, 500);
`;

