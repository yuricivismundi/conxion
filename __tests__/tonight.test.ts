import { describe, expect, it } from "vitest";
import { groupTonightByCity, tonightWhen, visitorCityFirst, type TonightSource } from "@/lib/events/tonight";

const NOW = new Date("2026-12-31T10:00:00Z");

const event = (id: string, city: string, country: string, date: string): TonightSource => ({
  id,
  title: id,
  city,
  country,
  venue: null,
  startsAt: `${date}T18:00:00Z`,
  endsAt: `${date}T22:00:00Z`,
});

describe("landing: where are you dancing tonight", () => {
  it("shows the day and hour in the event's own time zone and the visitor's language", () => {
    expect(tonightWhen({ startsAt: "2026-12-31T19:15:00Z", country: "Estonia" }, NOW, "en")).toEqual({ day: "Today", time: "21:15" });
    expect(tonightWhen({ startsAt: "2027-01-01T19:00:00Z", country: "Estonia" }, NOW, "es")).toEqual({ day: "Mañana", time: "21:00" });
    // Half past midnight in Tallinn is tomorrow there, even though it's still Dec 31 in UTC.
    expect(tonightWhen({ startsAt: "2026-12-31T22:30:00Z", country: "Estonia" }, NOW, "en")).toEqual({ day: "Tomorrow", time: "00:30" });
  });

  it("leaves the hour out when it isn't known or the event already started", () => {
    expect(tonightWhen({ startsAt: "2027-01-01T22:00:00Z", country: "Estonia" }, NOW, "en").time).toBe("");
    expect(tonightWhen({ startsAt: "2027-01-01T19:00:00Z", country: "Atlantis" }, NOW, "en").time).toBe("");
    expect(tonightWhen({ startsAt: "2026-12-29T19:00:00Z", country: "Spain" }, NOW, "en")).toEqual({ day: "Today", time: "" });
  });

  it("groups by city, busiest first, and skips what's over or too far away", () => {
    const cities = groupTonightByCity(
      [
        event("r1", "Riga", "Latvia", "2027-01-02"),
        event("t2", "tallinn ", "Estonia", "2027-01-04"),
        event("t1", "Tallinn", "Estonia", "2027-01-01"),
        event("over", "Riga", "Latvia", "2026-12-30"),
        event("far", "Riga", "Latvia", "2027-02-20"),
      ],
      { now: NOW }
    );
    expect(cities.map((item) => [item.city.toLowerCase(), item.count])).toEqual([
      ["tallinn", 2],
      ["riga", 1],
    ]);
    expect(cities[0].events.map((item) => item.id)).toEqual(["t1", "t2"]);
  });

  it("puts the visitor's city first, else one in their country", () => {
    const list = [
      { city: "Barcelona", country: "Spain", count: 3, events: [] },
      { city: "Málaga", country: "Spain", count: 2, events: [] },
      { city: "Tallinn", country: "Estonia", count: 1, events: [] },
    ];
    const first = (city: string | null, countryCode: string | null) => visitorCityFirst(list, { city, countryCode })[0].city;
    expect(first("Malaga", "ES")).toBe("Málaga");
    expect(first("Tartu", "EE")).toBe("Tallinn");
    expect(first(null, "US")).toBe("Barcelona");
    expect(visitorCityFirst([], { city: "Riga" })).toEqual([]);
  });
});
