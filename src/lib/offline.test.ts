import { describe, expect, it } from "vitest";
import { waitedSeconds } from "./offline";
describe("how long a queued inspection waited", () => {
  const now = Date.parse("2026-12-24T08:00:00Z");
  it("counts whole seconds", () => expect(waitedSeconds(now - 2 * 86400_000 - 400, now)).toBe(2 * 86400));
  it("is 0 when the device clock went backwards", () => expect(waitedSeconds(now + 3600_000, now)).toBe(0));
});
