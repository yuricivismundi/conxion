import { describe, expect, it } from "vitest";
import { mapsQueryText } from "@/lib/events/model";

describe("mapsQueryText", () => {
  it("drops 'between streets' hints and repeated city/country (flyer-filled Mexican address)", () => {
    expect(
      mapsQueryText({
        venueName: "Jardín de Francia",
        venueAddress: "Av. Montevideo entre Toronto y Bogotá, Providencia 4a Secc., Providencia, Mexico",
        city: "Providencia",
        country: "Mexico",
      })
    ).toBe("Jardín de Francia, Av. Montevideo, Providencia 4a Secc., Mexico");
  });

  it("keeps a normal address as is", () => {
    expect(
      mapsQueryText({ venueName: "Sala Olvido 15", venueAddress: "Calle del Olvido 15", city: "Madrid", country: "Spain" })
    ).toBe("Sala Olvido 15, Calle del Olvido 15, Madrid, Spain");
  });

  it("doesn't drop a city just because the venue is named after it", () => {
    expect(mapsQueryText({ venueName: "Paris Dance Studio", venueAddress: null, city: "Paris", country: "France" })).toBe(
      "Paris Dance Studio, Paris, France"
    );
  });

  it("skips an address that only repeats the venue name", () => {
    expect(mapsQueryText({ venueName: "Bogatell", venueAddress: "Bogatell, Barcelona", city: "Barcelona", country: "Spain" })).toBe(
      "Bogatell, Barcelona, Spain"
    );
  });

  it("is empty with nothing to search", () => {
    expect(mapsQueryText({ venueName: null, venueAddress: null, city: "", country: "" })).toBe("");
  });
});
