/**
 * Public pages that list local dance events, per city. The weekly job (/api/cron/collect) reads each city
 * once a week; festivals anywhere in the city's country are kept too. Checked Dec 2026: robots.txt allows crawling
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
      // WeDance (Helsinki's own events app): robots.txt allows crawling (it blocks AI-training bots; we don't train).
      // salsavida's Helsinki page lists classes only, so only its festivals page is read.
      "https://appwedance.com/en/helsinki/events",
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
  {
    key: "seville",
    city: "Seville",
    country: "Spain",
    sources: [
      "https://www.salsavida.com/guides/spain/andalucia/sevilla/",
      "https://www.goandance.com/en/events/bachata/spain/andalucia",
    ],
  },
  {
    key: "malaga",
    city: "Málaga",
    country: "Spain",
    sources: [
      "https://www.salsavida.com/guides/spain/andalucia/malaga/",
      "https://www.goandance.com/en/events/bachata/spain/andalucia",
    ],
  },
  {
    key: "london",
    city: "London",
    country: "United Kingdom",
    sources: [
      "https://www.salsavida.com/guides/united-kingdom/england/london/",
      "https://www.salsavida.com/guides/united-kingdom/england/london/festivals/",
    ],
  },
  {
    key: "paris",
    city: "Paris",
    country: "France",
    sources: ["https://www.salsavida.com/guides/france/paris/", "https://www.goandance.com/en/events/bachata/france/ile-de-france"],
  },
  {
    key: "berlin",
    city: "Berlin",
    country: "Germany",
    sources: ["https://www.salsavida.com/guides/germany/berlin/", "https://www.goandance.com/en/events/bachata/germany/berlin"],
  },
  {
    key: "milan",
    city: "Milan",
    country: "Italy",
    sources: ["https://www.salsavida.com/guides/italy/milan/", "https://www.goandance.com/en/events/bachata/italy/lombardia"],
  },
  {
    key: "rome",
    city: "Rome",
    country: "Italy",
    sources: ["https://www.salsavida.com/guides/italy/rome/", "https://www.goandance.com/en/events/bachata/italy/lazio"],
  },
  {
    key: "amsterdam",
    city: "Amsterdam",
    country: "Netherlands",
    sources: ["https://www.salsavida.com/guides/netherlands/amsterdam/", "https://www.goandance.com/en/events/bachata/netherlands"],
  },
  {
    key: "lisbon",
    city: "Lisbon",
    country: "Portugal",
    sources: ["https://www.salsavida.com/guides/portugal/lisbon/", "https://www.goandance.com/en/events/bachata/portugal"],
  },
  // Only go&dance so far (festivals and bigger parties). Add a local listing or Telegram channel for weekly socials.
  { key: "warsaw", city: "Warsaw", country: "Poland", sources: ["https://www.goandance.com/en/events/bachata/poland"] },
  { key: "prague", city: "Prague", country: "Czechia", sources: ["https://www.goandance.com/en/events/bachata/czechia"] },
  { key: "vienna", city: "Vienna", country: "Austria", sources: ["https://www.goandance.com/en/events/bachata/austria"] },
  { key: "mexico-city", city: "Mexico City", country: "Mexico", sources: ["https://www.salsavida.com/guides/mexico/mexico-city/"] },
];

export function findCollectorCity(key: string) {
  return COLLECTOR_CITIES.find((c) => c.key === key.trim().toLowerCase()) ?? null;
}
