/* Pure rules shared by pages and unit tests (no network, no React). */
import type { AssetFault } from "./types";

export type Size = "s" | "m" | "l";
export interface Slot { w: string; size: Size; hidden: boolean }

/** layouts may come from an older / newer app version: keep only well-formed slots of widgets this version knows */
export function cleanLayout(raw: unknown, known: Set<string>): Slot[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: Slot[] = [];
  for (const x of raw) {
    if (!x || typeof x !== "object") continue;
    const s = x as Record<string, unknown>;
    const w = String(s.w ?? ""); const size = s.size === "s" || s.size === "m" || s.size === "l" ? s.size : "m";
    if (!known.has(w) || seen.has(w)) continue;
    seen.add(w); out.push({ w, size, hidden: s.hidden === true });
  }
  return out;
}

/** faults of the last 30 days whose unit had a previous fault at most 30 days earlier */
export function repeatFaults<T extends Pick<AssetFault, "asset_id" | "reported_at">>(list: T[], now = Date.now()) {
  const byAsset = new Map<string, T[]>();
  for (const x of list) byAsset.set(x.asset_id, [...(byAsset.get(x.asset_id) ?? []), x]);
  const since = now - 30 * 86400_000; const out: T[] = [];
  for (const l of byAsset.values()) {
    const s = [...l].sort((a, b) => a.reported_at.localeCompare(b.reported_at));
    s.forEach((x, i) => { const at = Date.parse(x.reported_at); if (i > 0 && at >= since && at - Date.parse(s[i - 1].reported_at) <= 30 * 86400_000) out.push(x); });
  }
  return out.sort((a, b) => b.reported_at.localeCompare(a.reported_at));
}

/** The status a fault had before event i. The server leaves from_status empty on some changes (e.g. open → in progress),
    so it is read from the previous event; a fault always starts "open". */
export function statusBefore(events: { from_status: string | null; to_status: string | null }[], i: number): string {
  if (events[i]?.from_status) return events[i].from_status!;
  for (let k = i - 1; k >= 0; k--) if (events[k].to_status) return events[k].to_status!;
  return "open";
}
