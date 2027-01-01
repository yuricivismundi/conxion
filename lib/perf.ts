/**
 * Load-time marks for measuring real pages on a phone.
 *
 * Off unless the address has ?perf (e.g. /messages?perf=1). When on, each mark is the time since
 * the page started loading, and all marks are written into the tab title, where a tester or a
 * browser tool can read them without opening developer tools.
 */
type PerfWindow = Window & { __cxPerf?: string[] };

export function perfEnabled(): boolean {
  if (typeof window === "undefined") return false;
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
    document.title = `PERF ${marks.join(" ")}`;
  } catch {
    /* measuring must never break the page */
  }
}
