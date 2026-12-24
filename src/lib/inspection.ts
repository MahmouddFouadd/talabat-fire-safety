/* Pure rules of the inspection form and its drafts (no network, no React). */
import type { InspectionPayload } from "./offline";
import { cairoToday, weekStartOf } from "./week";

/** What the branch has installed now. */
export interface Installed { p6: number; co2: number; fs: number; hc: number; customs: { code: string; kind: "count" | "check"; qty: number }[] }
/** Quantities a draft was filled against, by section code. */
export type QtySnapshot = Record<string, number>;

const COUNTED = ["p6", "co2", "fs"] as const;
export const snapshotOf = (i: Installed): QtySnapshot => ({ p6: i.p6, co2: i.co2, fs: i.fs, hc: i.hc, ...Object.fromEntries(i.customs.map((c) => [c.code, c.qty])) });

export function freshPayload(clientId: string, storeCode: string, i: Installed): InspectionPayload {
  return {
    client_id: clientId, store_code: storeCode,
    p6: { good: i.p6, dmg: 0, miss: 0 }, co2: { good: i.co2, dmg: 0, miss: 0 }, fs: { good: i.fs, dmg: 0, miss: 0 },
    hc: { ok: i.hc, hose: "good", valve: "good", glass: "good" },
    al: { system: "ok", battery: "good", detectors: "good", mcp: "good", sounders: "working" },
    fp: { available: false, running: "na", tested: "na" },
    items: Object.fromEntries(i.customs.map((c) => [c.code, c.kind === "count" ? { good: c.qty, dmg: 0, miss: 0 } : { ok: true }])),
  };
}

type Count = { good?: number; dmg?: number; miss?: number };
/** Same faults as before, the rest of the current quantity counted as good. */
function refit<T extends Count>(v: T, qty: number): T {
  const dmg = Math.min(v.dmg ?? 0, qty); const miss = Math.min(v.miss ?? 0, qty - dmg);
  return { ...v, dmg, miss, good: qty - dmg - miss };
}

/** Brings a draft in line with what the branch has now. `changed` = the sections that were adjusted, so the person can be told.
    `was` is missing in drafts of older versions: then only values that are impossible now are adjusted. */
export function fitToInstalled(p: InspectionPayload, was: QtySnapshot | undefined, now: Installed): { payload: InspectionPayload; changed: string[] } {
  const changed: string[] = []; const out: InspectionPayload = { ...p, items: { ...(p.items ?? {}) } };
  const differs = (code: string, v: Count, qty: number) =>
    was?.[code] !== undefined ? was[code] !== qty : Math.max(v.good ?? 0, v.dmg ?? 0, v.miss ?? 0) > qty;
  for (const k of COUNTED) if (differs(k, p[k], now[k])) { out[k] = refit(p[k], now[k]); changed.push(k); }
  if (was?.hc !== undefined ? was.hc !== now.hc : p.hc.ok > now.hc) {
    const broken = Math.max(0, (was?.hc ?? p.hc.ok) - p.hc.ok);
    out.hc = { ...p.hc, ok: Math.max(0, now.hc - broken) }; changed.push("hc");
  }
  // a draft of an older version keeps no quantities: cabinets added since would look faulty, so the person is asked to check
  else if (was?.hc === undefined && p.hc.ok < now.hc) changed.push("hc");
  const fresh = freshPayload("", "", now).items!;
  for (const c of now.customs) {
    const v = p.items?.[c.code];
    if (!v || (c.kind === "check" ? v.ok === undefined : v.good === undefined)) { out.items![c.code] = { ...fresh[c.code], ...(v?.rmk ? { rmk: v.rmk } : {}) }; changed.push(c.code); }
    else if (c.kind === "count" && differs(c.code, v, c.qty)) { out.items![c.code] = refit(v, c.qty); changed.push(c.code); }
  }
  for (const code of Object.keys(out.items!)) if (!now.customs.some((c) => c.code === code)) delete out.items![code];
  return { payload: changed.length || Object.keys(out.items!).length !== Object.keys(p.items ?? {}).length ? out : p, changed };
}

const sectionOf = (p: InspectionPayload, code: string): unknown => (code in p ? p[code as keyof InspectionPayload] : p.items?.[code]);
const same = (a: unknown, b: unknown) => {
  const flat = (x: unknown) => JSON.stringify(Object.entries((x ?? {}) as object).filter(([, v]) => v !== "" && v !== undefined).sort(([m], [n]) => m.localeCompare(n)));
  return flat(a) === flat(b);
};
/** Sections nobody touched: still exactly as the form starts, and not marked as touched. Sections with nothing installed need no check. */
export function untouchedSections(p: InspectionPayload, sections: string[], touched: string[], now: Installed): string[] {
  const fresh = freshPayload("", "", now);
  const empty = (c: string) => (c === "p6" || c === "co2" || c === "fs" || c === "hc") && now[c] === 0;
  return sections.filter((c) => !touched.includes(c) && !empty(c) && same(sectionOf(p, c), sectionOf(fresh, c)));
}

/** A draft saved before the current week (Saturday to Friday, Cairo). */
export const fromEarlierWeek = (savedAt: number, now = new Date()) => weekStartOf(cairoToday(new Date(savedAt))) < weekStartOf(cairoToday(now));

/** The page to show when the asked page no longer exists (its last row was solved or deleted), or null when it is fine. */
export function pageInstead(page: number, rows: number, count: number, size: number): number | null {
  if (page <= 0 || rows > 0) return null;
  return Math.min(page - 1, Math.max(0, Math.ceil(count / size) - 1));
}

type Item = { inspection_id: string; type_code: string; kind: "count" | "check"; qty: number; good: number | null; dmg: number | null; miss: number | null; status: string; rmk: string | null };
/** CSV columns of the equipment types added by the admin: one group per type that appears in the exported inspections. */
export function customCsv(items: Item[]): { header: string[]; cells: (inspectionId: string) => (string | number | null)[] } {
  const kinds = new Map<string, Set<string>>(); const by = new Map<string, Item>();
  for (const i of items) { kinds.set(i.type_code, (kinds.get(i.type_code) ?? new Set()).add(i.kind)); by.set(`${i.inspection_id}|${i.type_code}`, i); }
  const cols = [...kinds].sort(([a], [b]) => a.localeCompare(b)).flatMap(([code, k]) =>
    ([...(k.has("count") ? ["qty", "good", "dmg", "miss"] : []), "status", "rmk"] as (keyof Item)[]).map((f) => [code, f] as const));
  return {
    header: cols.map(([code, f]) => `${code}_${f}`),
    cells: (id) => cols.map(([code, f]) => { const x = by.get(`${id}|${code}`); return x ? x[f] : null; }),
  };
}
