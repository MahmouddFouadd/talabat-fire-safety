import { describe, expect, it } from "vitest";
import { membershipOverlaps } from "./membership";

describe("team membership at the time of the report period", () => {
  const m = (joined: string, left: string | null) => ({ joined_at: joined, left_at: left });
  it("a current member counts from the day they joined", () => {
    expect(membershipOverlaps(m("2026-12-01T08:00:00Z", null), "2026-12-01", "2026-12-07")).toBe(true);
    expect(membershipOverlaps(m("2026-12-10T08:00:00Z", null), "2026-12-01", "2026-12-07")).toBe(false);
  });
  it("someone who left after the period still counts for that period", () => {
    expect(membershipOverlaps(m("2026-11-01T08:00:00Z", "2026-12-10T08:00:00Z"), "2026-12-01", "2026-12-07")).toBe(true);
  });
  it("someone who left before the period does not", () => {
    expect(membershipOverlaps(m("2026-11-01T08:00:00Z", "2026-11-20T08:00:00Z"), "2026-12-01", "2026-12-07")).toBe(false);
  });
  it("uses Cairo days (late-evening UTC events belong to the next Cairo day)", () => {
    expect(membershipOverlaps(m("2026-11-30T23:30:00Z", null), "2026-12-01", "2026-12-01")).toBe(true);   // 01:30 Cairo on Dec 1
  });
});
