import { describe, expect, it } from "vitest";
import { localInputToUtcIso, utcIsoToLocalInput, shiftEndWithStart, defaultEventStartLocal, eventTimeZone } from "@/lib/events/zoned-time";
describe("zoned time", () => {
  it("Barcelona 20:00 in winter is 19:00 UTC, whatever the device zone", () => {
    expect(localInputToUtcIso("2027-01-02T20:00", "Europe/Madrid")).toBe("2027-01-02T19:00:00.000Z");
    expect(localInputToUtcIso("2027-07-02T20:00", "Europe/Madrid")).toBe("2027-07-02T18:00:00.000Z");
    expect(localInputToUtcIso("2027-01-02T20:00", "Europe/Tallinn")).toBe("2027-01-02T18:00:00.000Z");
    expect(localInputToUtcIso("2027-01-02T20:00", "America/Mexico_City")).toBe("2027-01-03T02:00:00.000Z");
  });
  it("round-trips for the edit form", () => {
    expect(utcIsoToLocalInput("2027-01-02T19:00:00.000Z", "Europe/Madrid")).toBe("2027-01-02T20:00");
    expect(utcIsoToLocalInput("2027-03-28T01:30:00.000Z", "Europe/Madrid")).toBe("2027-03-28T03:30");
  });
  it("moves the end with the start", () => {
    expect(shiftEndWithStart("2027-01-01T13:30", "2027-01-02T13:30", "2027-01-01T16:30")).toBe("2027-01-02T16:30");
    expect(shiftEndWithStart("2027-01-01T13:30", "2027-01-01T20:00", "2027-01-01T16:30")).toBe("2027-01-01T23:00");
  });
  it("defaults to 20:00, tomorrow after 18:00", () => {
    expect(defaultEventStartLocal(new Date(2027, 0, 1, 13, 30))).toBe("2027-01-01T20:00");
    expect(defaultEventStartLocal(new Date(2027, 0, 1, 19, 0))).toBe("2027-01-02T20:00");
    expect(defaultEventStartLocal(new Date(2027, 0, 31, 22, 0))).toBe("2027-02-01T20:00");
  });
  it("zone from country, else device", () => {
    expect(eventTimeZone("Spain")).toBe("Europe/Madrid");
    expect(typeof eventTimeZone("Atlantis")).toBe("string");
  });
});
