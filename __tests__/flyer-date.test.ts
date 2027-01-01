import { describe, expect, it } from "vitest";
import { alignYearWithWeekday, shiftYear } from "@/lib/events/flyer-date";

describe("alignYearWithWeekday", () => {
  it("an old 'Domingo 27 de diciembre' flyer read on 1 Jan 2027 is 27 Dec 2026", () => {
    // 27 Dec 2027 is a Monday; 27 Dec 2026 is a Sunday.
    expect(alignYearWithWeekday("2027-12-27", "Sunday")).toBe("2026-12-27");
  });

  it("keeps the date when the weekday already matches", () => {
    expect(alignYearWithWeekday("2027-01-02", "saturday")).toBe("2027-01-02");
  });

  it("can move forward a year too", () => {
    // 10 Jan 2027 is a Sunday, 10 Jan 2028 a Monday.
    expect(alignYearWithWeekday("2027-01-10", "Monday")).toBe("2028-01-10");
  });

  it("leaves it alone with no weekday, an unknown word or no matching year nearby", () => {
    expect(alignYearWithWeekday("2027-12-27", "")).toBe("2027-12-27");
    expect(alignYearWithWeekday("2027-12-27", "domingo")).toBe("2027-12-27");
    expect(alignYearWithWeekday("2027-12-27", "Thursday")).toBe("2027-12-27");
  });
});

describe("shiftYear", () => {
  it("moves a festival's last day by the same year", () => {
    expect(shiftYear("2027-12-29", "2027-12-27", "2026-12-27")).toBe("2026-12-29");
    expect(shiftYear("2027-12-29", "2027-12-27", "2027-12-27")).toBe("2027-12-29");
  });
});
