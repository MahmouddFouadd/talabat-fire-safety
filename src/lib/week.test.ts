import { describe, expect, it } from "vitest";
import { weekStartOf, weekEndOf, addDays, cairoToday } from "./week";
describe("week (Saturday → Friday, Africa/Cairo)", () => {
  it("Saturday is its own week start", () => expect(weekStartOf("2026-12-12")).toBe("2026-12-12"));
  it("Friday belongs to the previous Saturday", () => expect(weekStartOf("2026-12-18")).toBe("2026-12-12"));
  it("Sunday belongs to the previous Saturday", () => expect(weekStartOf("2026-12-13")).toBe("2026-12-12"));
  it("next Saturday starts a new week", () => expect(weekStartOf("2026-12-19")).toBe("2026-12-19"));
  it("crosses year boundary", () => expect(weekStartOf("2027-01-01")).toBe("2026-12-26"));
  it("week ends on Friday", () => expect(new Date(weekEndOf("2026-12-12") + "T00:00:00Z").getUTCDay()).toBe(5));
  it("every day of a year maps to a Saturday at most 6 days earlier", () => {
    for (let i = 0; i < 366; i++) {
      const d = addDays("2026-01-01", i); const ws = weekStartOf(d);
      expect(new Date(ws + "T00:00:00Z").getUTCDay()).toBe(6);
      expect((Date.parse(d) - Date.parse(ws)) / 864e5).toBeLessThanOrEqual(6);
    }
  });
  it("Cairo midnight: Friday 23:59 Cairo is still the old week, Saturday 00:00 Cairo the new one", () => {
    // Cairo is UTC+2 in December
    expect(weekStartOf(cairoToday(new Date("2026-12-18T21:59:00Z")))).toBe("2026-12-12");
    expect(weekStartOf(cairoToday(new Date("2026-12-18T22:00:00Z")))).toBe("2026-12-19");
  });
  it("addDays", () => expect(addDays("2026-12-12", 6)).toBe("2026-12-18"));
});
