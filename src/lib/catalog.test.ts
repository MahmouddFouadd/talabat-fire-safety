import { describe, expect, it, vi } from "vitest";
vi.mock("./supabase", () => ({ supabase: {} }));
import { activeBelow, specsOf, unitCode, type CatalogNode } from "./catalog";
import { tableMissing } from "./filters";

const node = (code: string, parent_code: string | null, active = true, kind: "group" | "type" = "type"): CatalogNode =>
  ({ code, parent_code, active, kind, department: "electrical", name_ar: code, name_en: code, max_number: 99, builtin: false, sort: 1 });

describe("fallback lists", () => {
  it("only a table that does not exist uses the built-in list; other failures are errors", () => {
    expect(tableMissing({ code: "42P01" })).toBe(true);
    expect(tableMissing({ code: "PGRST205" })).toBe(true);
    for (const e of [{ code: "42501" }, { code: "PGRST301" }, { code: "", message: "TypeError: Failed to fetch" }, new Error("x"), null]) expect(tableMissing(e)).toBe(false);
  });
});
describe("equipment catalog", () => {
  it("lists what stays on under a switched-off category, at any depth", () => {
    const all = [node("A", null, true, "group"), node("B", "A", false, "group"), node("C", "B"), node("D", "A"), node("E", "A", false), node("X", null)];
    expect(activeBelow(all, "A").map((x) => x.code)).toEqual(["C", "D"]);
    expect(activeBelow([node("A", "B"), node("B", "A")], "A").map((x) => x.code)).toEqual(["B"]);   // a loop does not hang
  });
  it("unit codes look like the ones the database gives", () => expect([unitCode("RE", 3), unitCode("FRESH", 1), unitCode("AC", 5)]).toEqual(["RE-3", "Fresh-1", "AC 5"]));
});
describe("extra unit data", () => {
  it("trims, and drops only rows that are completely empty", () => expect(specsOf([[" القدرة ", " 1.5 HP "], ["", " "]])).toEqual({ specs: { "القدرة": "1.5 HP" } }));
  it("refuses a value without a name and a repeated name", () => {
    expect(specsOf([["", "1.5"]]).problem).toBe("name");
    expect(specsOf([["القدرة", "1"], ["القدرة ", "2"]]).problem).toBe("dup");
  });
});
