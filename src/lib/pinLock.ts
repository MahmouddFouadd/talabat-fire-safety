/* How long a PIN is locked, from the server's `until` (an ISO time, "infinity", or nothing from an older server). */
const LONG = 2 * 3600_000;
export type PinLock = { kind: "unknown" } | { kind: "long" } | { kind: "until"; at: Date };
/** the server locks for 15 minutes, 1 hour or 24 hours. A day is not worth waiting for (the person needs the password and a new PIN), also when part of it has passed */
export function pinLock(until: string | null | undefined, now = Date.now()): PinLock {
  if (!until) return { kind: "unknown" };
  const at = Date.parse(until);
  if (Number.isNaN(at)) return { kind: /^infinity$/i.test(until) ? "long" : "unknown" };
  return at - now >= LONG ? { kind: "long" } : { kind: "until", at: new Date(at) };
}
