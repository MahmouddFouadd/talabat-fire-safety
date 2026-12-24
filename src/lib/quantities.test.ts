import { describe, expect, it } from "vitest";
import { applyQty, badQty, changesOf, readQty, rebase, savedQty, setQty } from "./quantities";
import type { StoreEquipment } from "./types";

const eq = [{ store_code: "A", p6_qty: 6, co2_qty: 1, fs_qty: 0, hc_total: 2 }] as StoreEquipment[];
const saved = savedQty(eq, [{ store_code: "A", type_code: "light", qty: 4 }]);

describe("quantity edits", () => {
  it("only the touched cell is sent, with the number that was on the screen", () => {
    expect(changesOf(setQty({}, saved, "A", "p6", 7))).toEqual([{ store_code: "A", type_code: "p6", from: 6, to: 7 }]);
  });
  it("typing the saved number back removes the edit; a second change keeps the first \"from\"", () => {
    const e = setQty(setQty({}, saved, "A", "p6", 7), saved, "A", "p6", 8);
    expect(changesOf(e)).toEqual([{ store_code: "A", type_code: "p6", from: 6, to: 8 }]); expect(setQty(e, saved, "A", "p6", 6)).toEqual({});
  });
  it("not registered (null) is not the same as 0", () => {
    expect(saved("B", "p6")).toBeNull(); expect(saved("A", "fs")).toBe(0); expect(saved("A", "other")).toBe(0);
    expect(changesOf(setQty({}, saved, "B", "p6", 0))).toEqual([{ store_code: "B", type_code: "p6", from: null, to: 0 }]);
  });
  it("putting back a number that is no longer the saved one is an edit, not an undo", () => {
    const e = setQty({}, saved, "A", "p6", 7); const now = (n: number) => savedQty([{ ...eq[0], p6_qty: n }], []); const back = (n: number) => changesOf(setQty(e, now(n), "A", "p6", 6));
    expect(back(7)).toEqual([{ store_code: "A", type_code: "p6", from: 7, to: 6 }]);   // our own save, its answer was lost
    expect(back(9)).toEqual([{ store_code: "A", type_code: "p6", from: 6, to: 6 }]);   // someone else's 9: the server refuses and both are shown
    expect(setQty(e, now(7), "A", "p6", 7)).toEqual({});
  });
  it("a number typed in a branch without quantities can be undone with 0", () => { expect(setQty(setQty({}, saved, "B", "p6", 3), saved, "B", "p6", 0)).toEqual({}); });
  it("the lists after a save hold exactly the saved changes", () => {
    const r = applyQty(eq, [{ store_code: "A", type_code: "light", qty: 4 }], [{ store_code: "A", type_code: "p6", from: 6, to: 7 }, { store_code: "A", type_code: "light", from: 4, to: 0 }, { store_code: "B", type_code: "co2", from: null, to: 2 }]);
    const s = savedQty(r.eq, r.items);
    expect(["p6", "co2", "fs", "hc", "light"].map((k) => s("A", k))).toEqual([7, 1, 0, 2, 0]); expect(["p6", "co2", "fs", "hc"].map((k) => s("B", k))).toEqual([0, 2, 0, 0]);
  });
  it("an empty box is not 0", () => {
    expect(readQty("")).toBeNaN(); expect(readQty(" ")).toBeNaN(); expect(readQty("0")).toBe(0);
    for (const v of [NaN, -1, 1.5, 10000]) expect(badQty(v)).toBe(true); expect(badQty(0)).toBe(false);
  });
  it("after a conflict the edit stays, on top of the new number, and is reported", () => {
    const e = setQty(setQty({}, saved, "A", "p6", 7), saved, "A", "co2", 3);
    const now = savedQty([{ ...eq[0], p6_qty: 9, co2_qty: 3 }], []);
    expect(rebase(e, now)).toEqual({ edits: { A: { p6: { from: 9, to: 7 } } }, moved: [{ store_code: "A", type_code: "p6", from: 9, was: 6, to: 7 }] });
  });
});
