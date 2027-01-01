// Sharing and copying links.
// Copying can fail (clipboard blocked in some browsers and in-app browsers, or no permission), so each step
// falls back to the next, and when nothing works the caller shows the link for people to copy by hand.

/** Copies text; false when the browser wouldn't let us. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* try the older way below */
  }
  try {
    if (typeof document === "undefined") return false;
    const box = document.createElement("textarea");
    box.value = text;
    box.setAttribute("readonly", "");
    box.style.position = "fixed";
    box.style.opacity = "0";
    document.body.appendChild(box);
    box.select();
    const ok = document.execCommand("copy");
    box.remove();
    return ok;
  } catch {
    return false;
  }
}

export type ShareOutcome = "shared" | "copied" | "cancelled" | "manual";

/**
 * Opens the share sheet where there is one (phones, the iPhone app), otherwise copies the link.
 * "manual" means neither worked: show the link so it can be copied by hand.
 */
export async function shareOrCopyLink(url: string, title?: string): Promise<ShareOutcome> {
  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    try {
      await navigator.share({ title, url });
      return "shared";
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return "cancelled";
      // Share sheet refused (e.g. not allowed here): fall back to copying.
    }
  }
  return (await copyText(url)) ? "copied" : "manual";
}
