import { describe, expect, it } from "vitest";
import { cleanLayout, repeatFaults, statusBefore } from "./rules";

describe("cleanLayout", () => {
  const known = new Set(["a", "b", "c"]);
  it("keeps order, size and hidden of known widgets", () => {
    expect(cleanLayout([{ w: "b", size: "l", hidden: true }, { w: "a", size: "s", hidden: false }], known))
      .toEqual([{ w: "b", size: "l", hidden: true }, { w: "a", size: "s", hidden: false }]);
  });
  it("drops unknown or duplicated widgets and junk; bad size falls back to m", () => {
    expect(cleanLayout([{ w: "zzz", size: "s" }, null, 3, { w: "a", size: "xl" }, { w: "a", size: "s" }], known)).toEqual([{ w: "a", size: "m", hidden: false }]);
  });
  it("a non-list is an empty layout", () => { expect(cleanLayout({ w: "a" }, known)).toEqual([]); });
});

describe("repeatFaults (same rule as maint_dashboard.repeat_30d)", () => {
  const now = Date.parse("2026-12-12T12:00:00Z");
  const f = (asset: string, at: string) => ({ asset_id: asset, reported_at: at });
  it("counts a fault reported within 30 days of the previous one on the same unit", () => {
    const l = [f("x", "2026-11-20T08:00:00Z"), f("x", "2026-12-10T08:00:00Z"), f("y", "2026-12-11T08:00:00Z")];
    expect(repeatFaults(l, now)).toEqual([f("x", "2026-12-10T08:00:00Z")]);
  });
  it("ignores gaps over 30 days and repeats older than 30 days", () => {
    const l = [f("x", "2026-09-01T08:00:00Z"), f("x", "2026-10-15T08:00:00Z"), f("x", "2026-11-01T08:00:00Z"), f("x", "2026-12-11T08:00:00Z")];
    expect(repeatFaults(l, now)).toEqual([]);
  });
});

describe("statusBefore", () => {
  const ev = (from_status: string | null, to_status: string | null) => ({ from_status, to_status });
  it("reads the previous status when the server left it empty, skipping notes", () => {
    const l = [ev(null, "open"), ev(null, null), ev(null, "in_progress"), ev("in_progress", "pending_close"), ev("pending_close", "resolved"), ev(null, "open")];
    expect(l.map((_, i) => statusBefore(l, i))).toEqual(["open", "open", "open", "in_progress", "pending_close", "resolved"]);
  });
});
