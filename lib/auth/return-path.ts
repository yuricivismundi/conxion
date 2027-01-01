// Where to send someone after they sign in or finish onboarding.
// A student who taps "Book session" on a teacher's shared Dance Page lands on /auth?next=<that page>;
// the sign-in code, the email link and onboarding all happen on other pages, so the path is kept in
// localStorage for a couple of hours and used once.

const KEY = "cx_auth_return_path_v1";
const MAX_AGE_MS = 2 * 60 * 60 * 1000;

export function safeReturnPath(value: string | null | undefined): string | null {
  const path = (value ?? "").trim();
  if (!path.startsWith("/") || path.startsWith("//") || path.startsWith("/\\")) return null;
  if (path.startsWith("/auth") || path.startsWith("/onboarding")) return null;
  return path.slice(0, 500);
}

export function rememberReturnPath(value: string | null | undefined) {
  const path = safeReturnPath(value);
  if (!path) return;
  try {
    localStorage.setItem(KEY, JSON.stringify({ path, at: Date.now() }));
  } catch {
    /* storage blocked: they land on the default page instead */
  }
}

/** Returns the remembered path (if still fresh) and forgets it. */
export function takeReturnPath(): string | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    localStorage.removeItem(KEY);
    const parsed = JSON.parse(raw) as { path?: string; at?: number };
    if (!parsed.at || Date.now() - parsed.at > MAX_AGE_MS) return null;
    return safeReturnPath(parsed.path);
  } catch {
    return null;
  }
}

/** The sign-in page, set to come back to the page the visitor is on. */
export function signInHref(): string {
  if (typeof window === "undefined") return "/auth";
  const here = safeReturnPath(`${window.location.pathname}${window.location.search}`);
  return here ? `/auth?next=${encodeURIComponent(here)}` : "/auth";
}
