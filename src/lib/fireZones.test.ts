import { describe, expect, it } from "vitest";
import { fill } from "./fill";
import { fireZonesOf, mainZone } from "./fireZones";

describe("zones of a fire-safety technician", () => {
  const row = (zone_id: string, active = true, staff_id = "t") => ({ zone_id, active, staff_id });
  it("shows only active rows of that person; the staff zone only when there is no row at all", () => {
    expect(fireZonesOf([row("a"), row("b", false), row("c", true, "x")], { id: "t", zone_id: "b" })).toEqual(["a"]);
    expect(fireZonesOf([row("b", false)], { id: "t", zone_id: "b" })).toEqual([]);
    expect(fireZonesOf([], { id: "t", zone_id: "b" })).toEqual(["b"]);
    expect(fireZonesOf([], { id: "t", zone_id: null })).toEqual([]);
  });
  it("keeps the main zone while it is still picked", () => {
    expect(mainZone(["a", "b"], "b")).toBe("b");
    expect(mainZone(["a", "b"], "c")).toBe("a");
    expect(mainZone([], "c")).toBeNull();
  });
});
describe("fill", () => {
  it("replaces known places only, and takes values literally", () => {
    expect(fill("{a} / {b} / {c}", { a: "$&", b: 2 })).toBe("$& / 2 / {c}");
  });
});
