import type { StoreEquipment, StoreItem } from "./types";

/* Quantity edits. An edit remembers the number the person saw ("from"), and only edits are sent: a quantity that did not
   load, or that nobody touched, is never written. The server refuses an edit whose "from" is no longer the saved number. */
export const BUILT = [["p6", "p6_qty"], ["co2", "co2_qty"], ["fs", "fs_qty"], ["hc", "hc_total"]] as const;
/** from: null = the branch has no quantities registered yet */
export interface QtyEdit { from: number | null; to: number }
export type QtyEdits = Record<string, Record<string, QtyEdit>>;
export interface QtyChange { store_code: string; type_code: string; from: number | null; to: number }
export type Saved = (store: string, type: string) => number | null;

export const badQty = (v: number) => !Number.isInteger(v) || v < 0 || v > 9999;
/** an empty or unreadable box is "no number" (NaN), never 0 */
export const readQty = (text: string) => (text.trim() === "" ? NaN : Number(text));

/** The saved number of one cell. Call it only with lists that have really loaded. */
export function savedQty(eq: StoreEquipment[], items: StoreItem[]): Saved {
  const base = new Map(eq.map((e) => [e.store_code, e])); const extra = new Map(items.map((i) => [`${i.store_code}|${i.type_code}`, i.qty]));
  return (store, type) => {
    const col = BUILT.find(([c]) => c === type)?.[1];
    return col ? base.get(store)?.[col] ?? null : extra.get(`${store}|${type}`) ?? 0;
  };
}

/** Adds one edit; typing the number saved now back removes it. "from" stays the number first seen, so the
    server can tell when it is old — unless the edit itself is what is saved now (its answer was lost). */
export function setQty(edits: QtyEdits, saved: Saved, store: string, type: string, to: number): QtyEdits {
  const row = { ...edits[store] }; const now = saved(store, type); const was = row[type];
  // not registered yet is shown as 0: putting 0 back after another number is an undo, not a registration
  if (to === now || (now === null && to === 0 && was && was.to !== 0)) delete row[type]; else row[type] = { from: was && was.to !== now ? was.from : now, to };
  const next = { ...edits, [store]: row };
  if (!Object.keys(row).length) delete next[store];
  return next;
}

export const changesOf = (edits: QtyEdits): QtyChange[] =>
  Object.entries(edits).flatMap(([store_code, r]) => Object.entries(r).map(([type_code, e]) => ({ store_code, type_code, ...e })));

/** The two lists after a successful save, so the screen shows the saved numbers even when loading them again fails. */
export function applyQty(eq: StoreEquipment[], items: StoreItem[], changes: QtyChange[]): { eq: StoreEquipment[]; items: StoreItem[] } {
  const base = new Map(eq.map((e) => [e.store_code, e])); const extra = new Map(items.map((i) => [`${i.store_code}|${i.type_code}`, i]));
  for (const c of changes) {
    const col = BUILT.find(([k]) => k === c.type_code)?.[1]; const key = `${c.store_code}|${c.type_code}`;
    if (col) base.set(c.store_code, { ...(base.get(c.store_code) ?? { store_code: c.store_code, p6_qty: 0, co2_qty: 0, fs_qty: 0, hc_total: 0 }), [col]: c.to, updated_at: new Date().toISOString() } as StoreEquipment);
    else if (c.to === 0) extra.delete(key); else extra.set(key, { ...extra.get(key), store_code: c.store_code, type_code: c.type_code, qty: c.to } as StoreItem);
  }
  return { eq: [...base.values()], items: [...extra.values()] };
}

/** After someone else saved: the edits that were made on an old number, moved onto the number saved now. */
export function rebase(edits: QtyEdits, saved: Saved): { edits: QtyEdits; moved: (QtyChange & { was: number | null })[] } {
  const moved: (QtyChange & { was: number | null })[] = []; const out: QtyEdits = {};
  for (const c of changesOf(edits)) {
    const now = saved(c.store_code, c.type_code);
    if (now === c.to) continue;
    if (now !== c.from) moved.push({ ...c, from: now, was: c.from });
    (out[c.store_code] ??= {})[c.type_code] = { from: now, to: c.to };
  }
  return { edits: out, moved };
}
