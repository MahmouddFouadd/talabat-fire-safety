import { describe, expect, it } from "vitest";
import { BUILTIN_PERMS } from "./access";
import { pinLock } from "./pinLock";
import { strong, tooLong } from "./password";
import { SCREENS, isHomeHash, mayOpen, type Screen } from "./screens";
import type { Role } from "./types";

const open = (s: Screen, role: Role, perms?: string[]) => mayOpen(SCREENS[s], role, perms ?? BUILTIN_PERMS[role] ?? [], BUILTIN_PERMS[role]);

describe("which screens open", () => {
  it("the admin opens everything", () => {
    for (const s of Object.keys(SCREENS) as Screen[]) expect(mayOpen(SCREENS[s], "admin", [])).toBe(true);
  });
  it("a built-in role keeps its screens until every permission of the screen is denied", () => {
    expect(open("/audits", "refrigeration_tech")).toBe(true);
    expect(open("/audits", "refrigeration_tech", ["audits.view"])).toBe(true);
    expect(open("/audits", "refrigeration_tech", ["faults.view"])).toBe(false);
  });
  it("an extra permission opens the screen for a role that does not have it", () => {
    expect(open("/performance", "refrigeration_tech")).toBe(false);
    expect(open("/performance", "refrigeration_tech", ["reports.performance"])).toBe(true);
    expect(open("/faults", "technician", ["faults.view"])).toBe(true);
  });
  it("either label permission opens the labels", () => {
    expect(open("/admin/labels", "custom", ["labels.templates"])).toBe(true);
    expect(open("/admin/labels", "custom", ["labels.print"])).toBe(true);
    expect(open("/admin/labels", "custom", [])).toBe(false);
  });
  it("every start page is known to the phone's back button", () => {
    for (const h of ["", "#/", "#/admin", "#/admin?zone=1", "#/tech", "#/m"]) expect(isHomeHash(h)).toBe(true);
    for (const h of ["#/admin/stores", "#/faults", "#/tech/history"]) expect(isHomeHash(h)).toBe(false);
  });
});

describe("PIN lock", () => {
  const now = Date.parse("2026-12-24T10:00:00Z");
  it("tells a short lock from a long or permanent one", () => {
    expect(pinLock("2026-12-24T10:15:00Z", now)).toEqual({ kind: "until", at: new Date("2026-12-24T10:15:00Z") });
    expect(pinLock("2026-12-25T10:00:00Z", now).kind).toBe("long");
    expect(pinLock("2026-12-25T09:52:00Z", now).kind).toBe("long");      // 8 minutes into a 24-hour lock
    expect(pinLock("infinity", now).kind).toBe("long");
  });
  it("an older server that sends no time gives the general text", () => {
    expect(pinLock(undefined, now).kind).toBe("unknown");
    expect(pinLock("soon", now).kind).toBe("unknown");
  });
});

describe("password rule", () => {
  it("10 to 72 bytes with a letter and a number", () => {
    expect(strong("abcdefgh12")).toBe(true);
    expect(strong("abcdefg12")).toBe(false);
    expect(strong("a1".repeat(36))).toBe(true);
    expect(strong("a1".repeat(36) + "x")).toBe(false);
    expect(tooLong("س".repeat(37))).toBe(true);
  });
});
