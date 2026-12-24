import { describe, expect, it } from "vitest";
import { cairoDayEnd, cairoDayStart, cairoStamp } from "./cairo";

describe("Cairo day limits", () => {
  it("winter days start at 22:00 UTC, summer days at 21:00 UTC", () => {
    expect(cairoDayStart("2026-12-20")).toBe("2026-12-19T22:00:00.000Z");
    expect(cairoDayStart("2026-07-10")).toBe("2026-07-09T21:00:00.000Z");
    // a fault reported at 00:30 on a summer night belongs to that day, not the day before
    const at = "2026-07-09T21:30:00.000Z";
    expect(at >= cairoDayStart("2026-07-10") && at < cairoDayEnd("2026-07-10")).toBe(true);
    expect(at < cairoDayEnd("2026-07-09")).toBe(false);
  });
  it("the days the clock moves are complete: no hour is lost or counted twice", () => {
    expect(cairoDayStart("2026-04-24")).toBe("2026-04-23T22:00:00.000Z");   // 00:00 does not exist, the day starts at 01:00
    expect(cairoDayEnd("2026-04-24")).toBe("2026-04-24T21:00:00.000Z");
    expect(cairoDayStart("2026-10-29")).toBe("2026-10-28T21:00:00.000Z");
    expect(cairoDayEnd("2026-10-29")).toBe("2026-10-29T22:00:00.000Z");     // 25 hours
  });
  it("refuses a date that is not a date", () => expect(() => cairoDayStart("x")).toThrow("INVALID_RANGE"));
  it("writes times for files in Cairo time", () => {
    expect(cairoStamp("2026-07-09T21:30:00+00:00")).toBe("2026-07-10 00:30");
    expect(cairoStamp(null)).toBe("");
  });
});
