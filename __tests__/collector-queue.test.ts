import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reviewableQueueDate, rollQueueDateForward } from "@/lib/events/collector/scheduled";

// Dec 31 2026, 19:00 UTC = 21:00 in Helsinki.
const NOW = new Date("2026-12-31T19:00:00Z");
const TODAY = "2026-12-31";
const base = { title: "Test social", venue: "Club", city: "Helsinki", country: "Finland", timezone: "Europe/Helsinki" };

describe("collector review queue", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("drops a one-off event that ended earlier today", () => {
    expect(reviewableQueueDate(TODAY, { ...base, start: "14:00", end: "18:00" }, TODAY)).toBeNull();
  });

  it("keeps a one-off event later today", () => {
    expect(reviewableQueueDate(TODAY, { ...base, start: "22:00", end: "02:00" }, TODAY)).toBe(TODAY);
  });

  it("drops a one-off event from an earlier day", () => {
    expect(reviewableQueueDate("2026-12-20", { ...base, start: "20:00" }, TODAY)).toBeNull();
  });

  it("rolls a weekly social forward to its next date", () => {
    expect(rollQueueDateForward("2026-12-03", "weekly", TODAY)).toBe("2026-12-31");
    // Thursday 21:00–23:59 in Helsinki is still running at 21:00, so today counts.
    expect(reviewableQueueDate("2026-12-03", { ...base, start: "21:00", end: "23:59", repeat: "weekly" }, TODAY)).toBe(TODAY);
  });

  it("keeps an item without a start time (the importer reports what is missing)", () => {
    expect(reviewableQueueDate("2027-01-05", { ...base }, TODAY)).toBe("2027-01-05");
  });
});
