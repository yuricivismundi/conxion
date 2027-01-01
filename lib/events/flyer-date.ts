// Flyers often print "Domingo 27 de diciembre" with no year. The reader picks the next 27 December, but the
// weekday tells the real year: on 1 January 2027 the Sunday 27 December is 2026 (an old flyer), not 2027.

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

function parts(date: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  return m ? { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) } : null;
}

function weekdayOf(year: number, month: number, day: number) {
  const d = new Date(Date.UTC(year, month - 1, day));
  // 29 February in a year without one rolls into March: not a real date.
  return d.getUTCMonth() === month - 1 ? d.getUTCDay() : -1;
}

/** Moves a date without a printed year to the neighbouring year whose weekday matches the flyer. */
export function alignYearWithWeekday(date: string, weekday: string): string {
  const want = WEEKDAYS.indexOf(weekday.trim().toLowerCase());
  const p = parts(date);
  if (want < 0 || !p) return date;
  if (weekdayOf(p.year, p.month, p.day) === want) return date;
  for (const year of [p.year - 1, p.year + 1]) {
    if (weekdayOf(year, p.month, p.day) === want) return `${year}${date.slice(4)}`;
  }
  return date;
}

/** Same year shift for the last day of a festival. */
export function shiftYear(date: string, fromDate: string, toDate: string): string {
  const p = parts(date);
  const a = parts(fromDate);
  const b = parts(toDate);
  if (!p || !a || !b || a.year === b.year) return date;
  return `${p.year + (b.year - a.year)}${date.slice(4)}`;
}
