import { describe, expect, it } from "vitest";
import { formatDay, formatDayRange } from "@/lib/dates/range";

const now = new Date(Date.UTC(2027, 0, 2));

describe("formatDayRange", () => {
  it("same month", () => {
    expect(formatDayRange("2027-02-10", "2027-02-14", now)).toBe("Feb 10–14");
  });
  it("two months", () => {
    expect(formatDayRange("2027-02-27", "2027-03-02", now)).toBe("Feb 27 – Mar 2");
  });
  it("adds the year when it isn't this year", () => {
    expect(formatDayRange("2028-02-10", "2028-02-14", now)).toBe("Feb 10–14, 2028");
  });
  it("across new year", () => {
    expect(formatDayRange("2026-12-28", "2027-01-03", now)).toBe("Dec 28, 2026 – Jan 3, 2027");
  });
  it("one day, or one missing side", () => {
    expect(formatDayRange("2027-02-10", "2027-02-10", now)).toBe("Feb 10");
    expect(formatDayRange("2027-02-10", null, now)).toBe("Feb 10");
    expect(formatDayRange(null, null, now)).toBe("");
  });
});

describe("formatDay", () => {
  it("never shifts a day with the time zone", () => {
    expect(formatDay("2027-03-01", now)).toBe("Mar 1");
  });
});
