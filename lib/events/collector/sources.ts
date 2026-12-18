/**
 * Public pages that list local dance events, per city. Checked Dec 2026: robots.txt allows crawling
 * (salsavida.com: nothing disallowed; goandance.com: only /cart and /api blocked).
 * We keep only facts (what, when, where) in our own words, credit and link the source,
 * and an admin reviews everything before it's published. Add or remove URLs here.
 */
export type CollectorCity = {
  key: string;
  city: string;
  country: string;
  sources: string[];
};

export const COLLECTOR_CITIES: CollectorCity[] = [
  {
    key: "tallinn",
    city: "Tallinn",
    country: "Estonia",
    sources: [
      "https://www.salsavida.com/guides/estonia/tallinn/",
      "https://www.salsavida.com/guides/estonia/tallinn/festivals/",
      "https://www.goandance.com/en/events/bachata/estonia",
    ],
  },
  {
    key: "riga",
    city: "Riga",
    country: "Latvia",
    sources: [
      "https://www.salsavida.com/guides/latvia/riga/",
      "https://www.salsavida.com/guides/latvia/riga/festivals/",
      "https://www.goandance.com/en/events/bachata/latvia",
    ],
  },
  {
    key: "vilnius",
    city: "Vilnius",
    country: "Lithuania",
    sources: [
      "https://www.salsavida.com/guides/lithuania/vilnius/socials/",
      "https://www.salsavida.com/guides/lithuania/vilnius/festivals/",
      "https://www.goandance.com/en/events/bachata/lithuania",
    ],
  },
  {
    key: "helsinki",
    city: "Helsinki",
    country: "Finland",
    sources: [
      "https://www.salsavida.com/guides/finland/helsinki/",
      "https://www.salsavida.com/guides/finland/helsinki/festivals/",
      "https://www.goandance.com/en/events/bachata/finland",
    ],
  },
  {
    key: "stockholm",
    city: "Stockholm",
    country: "Sweden",
    sources: [
      "https://www.salsavida.com/guides/sweden/stockholm/",
      "https://www.goandance.com/en/events/bachata/sweden",
    ],
  },
  {
    key: "madrid",
    city: "Madrid",
    country: "Spain",
    sources: [
      "https://www.salsavida.com/guides/spain/comunidad-de-madrid/madrid/",
      "https://www.salsavida.com/es/guides/spain/madrid/festivals/",
      "https://www.goandance.com/en/events/bachata/spain/madrid",
      "https://www.goandance.com/en/events/salsa/spain/madrid",
    ],
  },
  {
    key: "barcelona",
    city: "Barcelona",
    country: "Spain",
    sources: [
      "https://www.salsavida.com/es/guides/spain/catalunya/barcelona/barcelona-city/",
      "https://www.goandance.com/en/events/bachata/spain/barcelona",
      "https://www.goandance.com/en/events/salsa/spain/barcelona",
      "https://www.goandance.com/en/events/kizomba/spain/barcelona",
    ],
  },
  {
    key: "valencia",
    city: "Valencia",
    country: "Spain",
    sources: [
      "https://www.salsavida.com/guides/spain/comunitat-valenciana/valencia/",
      "https://www.salsavida.com/es/guides/spain/comunitat-valenciana/valencia/festivals/",
      "https://www.goandance.com/en/events/bachata/spain/comunidad-valenciana",
    ],
  },
];

export function findCollectorCity(key: string) {
  return COLLECTOR_CITIES.find((c) => c.key === key.trim().toLowerCase()) ?? null;
}
