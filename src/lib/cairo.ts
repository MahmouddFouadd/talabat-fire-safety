/* Day limits in Africa/Cairo, summer time included (the clock moves at midnight: a day can start at 01:00). */
import { addDays, cairoToday } from "./week";

/** The instant a Cairo day (YYYY-MM-DD) starts, as an ISO time. */
export function cairoDayStart(day: string): string {
  const utc = Date.parse(`${day}T00:00:00Z`);
  if (Number.isNaN(utc)) throw new Error("INVALID_RANGE");
  const summer = new Date(utc - 3 * 3600_000);
  return (cairoToday(summer) === day ? summer : new Date(utc - 2 * 3600_000)).toISOString();
}
/** The first instant after a Cairo day: use it with "less than". */
export const cairoDayEnd = (day: string) => cairoDayStart(addDays(day, 1));

/** "YYYY-MM-DD HH:mm" in Cairo, for exported files. */
export const cairoStamp = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("sv-SE", { timeZone: "Africa/Cairo" }).slice(0, 16) : "";
