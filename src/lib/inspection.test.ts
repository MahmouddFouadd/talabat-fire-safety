import { describe, expect, it } from "vitest";
import { customCsv, fitToInstalled, freshPayload, fromEarlierWeek, pageInstead, snapshotOf, untouchedSections, type Installed } from "./inspection";

const now: Installed = { p6: 6, co2: 0, fs: 1, hc: 2, customs: [{ code: "emlight", kind: "count", qty: 3 }, { code: "door", kind: "check", qty: 1 }] };
const ALL = ["p6", "co2", "fs", "hc", "al", "fp", "emlight", "door"];
const p = () => freshPayload("c1", "DS1", now);

describe("a draft against the branch's current equipment", () => {
  it("is left alone when nothing changed, also with a sum still being edited", () => {
    const d = { ...p(), p6: { good: 5, dmg: 0, miss: 0 } };
    const r = fitToInstalled(d, snapshotOf(now), now);
    expect(r.changed).toEqual([]); expect(r.payload).toBe(d);
  });
  it("keeps the faults and counts the rest of the new quantity as good", () => {
    const d = { ...p(), p6: { good: 4, dmg: 1, miss: 1, rmk: "x" }, hc: { ...p().hc, ok: 1 } };
    const r = fitToInstalled(d, snapshotOf(now), { ...now, p6: 8, hc: 1 });
    expect(r.payload.p6).toEqual({ good: 6, dmg: 1, miss: 1, rmk: "x" });
    expect(r.payload.hc.ok).toBe(0);
    expect(r.changed).toEqual(["p6", "hc"]);
  });
  it("never leaves more faults than there are units", () => {
    const d = { ...p(), p6: { good: 0, dmg: 4, miss: 2 } };
    expect(fitToInstalled(d, snapshotOf(now), { ...now, p6: 3 }).payload.p6).toEqual({ good: 0, dmg: 3, miss: 0 });
  });
  it("adds a type that was added later and drops one that was removed", () => {
    const d = { ...p(), items: { old: { ok: true } } };
    const r = fitToInstalled(d, snapshotOf(now), now);
    expect(r.payload.items).toEqual({ emlight: { good: 3, dmg: 0, miss: 0 }, door: { ok: true } });
    expect(r.changed).toEqual(["emlight", "door"]);
  });
  it("a draft of an older version (no saved quantities) is only corrected where it is impossible", () => {
    const d = { ...p(), p6: { good: 5, dmg: 0, miss: 0 } };
    expect(fitToInstalled(d, undefined, now).changed).toEqual([]);
    expect(fitToInstalled(d, undefined, { ...now, hc: 1, p6: 2 }).changed).toEqual(["p6", "hc"]);
  });
  it("such a draft says so when cabinets were added since, and changes no answer", () => {
    const d = p(); const r = fitToInstalled(d, undefined, { ...now, hc: now.hc + 2 });
    expect(r.changed).toEqual(["hc"]); expect(r.payload.hc).toEqual(d.hc);
  });
});

describe("sections nobody touched", () => {
  it("lists every section that has something to check", () => expect(untouchedSections(p(), ALL, [], now)).toEqual(["p6", "fs", "hc", "al", "fp", "emlight", "door"]));
  it("leaves out touched and changed ones", () =>
    expect(untouchedSections({ ...p(), fs: { good: 0, dmg: 1, miss: 0 }, al: { ...p().al, rmk: "ok" } }, ALL, ["p6"], now)).toEqual(["hc", "fp", "emlight", "door"]));
});

it("knows a draft of an earlier Saturday to Friday week", () => {
  const sat = new Date("2026-12-19T08:00:00Z");
  expect(fromEarlierWeek(Date.parse("2026-12-18T12:00:00Z"), sat)).toBe(true);
  expect(fromEarlierWeek(Date.parse("2026-12-18T22:30:00Z"), sat)).toBe(false);   // already Saturday in Cairo
});

it("goes back to the last page that exists", () => {
  expect(pageInstead(1, 0, 25, 25)).toBe(0);
  expect(pageInstead(4, 0, 60, 25)).toBe(2);
  expect(pageInstead(0, 0, 0, 25)).toBeNull();
  expect(pageInstead(1, 3, 28, 25)).toBeNull();
});

it("CSV: a column group per added type; an inspection without it has empty cells", () => {
  const base = { good: null, dmg: null, miss: null, rmk: null };
  const x = customCsv([{ ...base, inspection_id: "a", type_code: "door", kind: "check", qty: 1, status: "issue", rmk: "مكسور" },
    { ...base, inspection_id: "b", type_code: "emlight", kind: "count", qty: 3, good: 2, dmg: 1, miss: 0, status: "issue" }]);
  expect(x.header).toEqual(["door_status", "door_rmk", "emlight_qty", "emlight_good", "emlight_dmg", "emlight_miss", "emlight_status", "emlight_rmk"]);
  expect(x.cells("a")).toEqual(["issue", "مكسور", null, null, null, null, null, null]);
  expect(x.cells("b")).toEqual([null, null, 3, 2, 1, 0, "issue", null]);
  expect(customCsv([]).header).toEqual([]);
});
