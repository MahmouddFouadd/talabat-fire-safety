/* Team membership periods (no network code, unit-tested). */
/** was the membership active on any day of [from, to] (Cairo days, inclusive)? */
export function membershipOverlaps(m: { joined_at: string; left_at: string | null }, from: string, to: string) {
  const day = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
  return day(m.joined_at) <= to && (!m.left_at || day(m.left_at) >= from);
}
