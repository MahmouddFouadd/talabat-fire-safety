/** Week = Saturday 00:00 → Friday 23:59, Africa/Cairo. Mirrors public.week_start_of() in SQL. */
export function cairoToday(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}
/** Saturday on or before the given date (YYYY-MM-DD). */
export function weekStartOf(isoDate: string): string {
  const d = new Date(isoDate + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 1) % 7));   // getUTCDay: Saturday = 6
  return d.toISOString().slice(0, 10);
}
/** Friday that ends the week starting on weekStart. */
export function weekEndOf(weekStart: string): string { return addDays(weekStart, 6); }
export function addDays(isoDate: string, n: number): string {
  const d = new Date(isoDate + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
