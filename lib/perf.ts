/**
 * Load-time marks for measuring real pages on a phone.
 *
 * Off unless the address had ?perf when the page loaded (e.g. /messages?perf=1); pages that tidy
 * their address afterwards keep it on. When on, each mark is the time since the page started
 * loading. The marks go into the tab title and into a small label at the bottom-left corner, where
 * a tester or a browser tool can read them without opening developer tools.
 */
type PerfWindow = Window & { __cxPerf?: string[] };

const PERF_ON_AT_LOAD = (() => {
  if (typeof window === "undefined") return false;
  try {
    return new URLSearchParams(window.location.search).has("perf");
  } catch {
    return false;
  }
})();

export function perfEnabled(): boolean {
  if (typeof window === "undefined") return false;
  if (PERF_ON_AT_LOAD) return true;
  try {
    return new URLSearchParams(window.location.search).has("perf");
  } catch {
    return false;
  }
}

export function perfMark(label: string): void {
  if (!perfEnabled()) return;
  try {
    const w = window as PerfWindow;
    const marks = (w.__cxPerf ??= []);
    marks.push(`${label}:${Math.round(performance.now())}`);
    const text = `PERF ${marks.join(" ")}`;
    document.title = text;
    let label$ = document.getElementById("cx-perf");
    if (!label$) {
      label$ = document.createElement("output");
      label$.id = "cx-perf";
      label$.setAttribute(
        "style",
        "position:fixed;left:4px;bottom:4px;z-index:2147483647;max-width:95vw;font:10px/1.2 monospace;color:#0f0;background:#000c;padding:2px 4px;pointer-events:none"
      );
      document.body.appendChild(label$);
    }
    label$.textContent = text;
  } catch {
    /* measuring must never break the page */
  }
}
