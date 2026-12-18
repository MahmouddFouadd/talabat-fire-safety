import { describe, expect, it } from "vitest";
import { parseQuick } from "./quickSearch";
describe("dashboard one-box equipment search", () => {
  it("empty text asks nothing", () => expect(parseQuick("  ")).toEqual({ primary: {}, fallback: null }));
  it("a branch code alone → that branch, falling back to a name search", () => expect(parseQuick("ds5")).toEqual({ primary: { store: "ds5" }, fallback: { q: "ds5" } }));
  it("code then unit → both", () => expect(parseQuick("DS5 RE-3")).toEqual({ primary: { store: "DS5", q: "RE-3" }, fallback: { q: "DS5 RE-3" } }));
  it("unit then code → both", () => expect(parseQuick("RE-3 DS5")).toEqual({ primary: { store: "DS5", q: "RE-3" }, fallback: { q: "RE-3 DS5" } }));
  it("a label with a dash is a unit, not a branch", () => expect(parseQuick("RE-3")).toEqual({ primary: { q: "RE-3" }, fallback: { store: "RE-3" } }));
  it("a name with spaces stays one name", () => expect(parseQuick("ثلاجة لحوم")).toEqual({ primary: { q: "ثلاجة لحوم" }, fallback: { store: "ثلاجة لحوم" } }));
  it("a branch name is tried when no unit matches", () => expect(parseQuick("Lebanon Square").fallback).toEqual({ store: "Lebanon Square" }));
  it("a number alone is a unit number", () => expect(parseQuick("3")).toEqual({ primary: { q: "3" }, fallback: { store: "3" } }));
});
