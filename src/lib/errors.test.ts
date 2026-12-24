import { describe, expect, it } from "vitest";
import { errorCode, errorText } from "./errors";

describe("errorText", () => {
  it("a record outside the user's scope is explained, not shown as a database message", () => {
    const e = { code: "PGRST116", message: "Cannot coerce the result to a single JSON object" };
    expect(errorText(e, "ar")).toBe("السجل ده مش موجود أو مش من صلاحياتك.");
    expect(errorText(e, "en")).not.toMatch(/JSON/);
  });
  it("a missing table does not name an outdated migration", () => {
    expect(errorText({ code: "PGRST205", message: "x" }, "en")).not.toMatch(/\d/);
  });
  it("refused saves say what to do; a zone in use names who uses it", () => {
    expect(errorText({ code: "P0001", message: "ACCESS_CHANGED" }, "en")).toMatch(/Nothing was saved/);
    expect(errorText({ code: "P0001", message: "SETTING_CHANGED: overdue_days" }, "ar")).not.toMatch(/overdue_days/);
    expect(errorText({ code: "P0001", message: "ZONE_IN_USE: Karim، فني كهرباء" }, "ar")).toMatch(/امسحها: Karim، فني كهرباء$/);
  });
});

/** every code the server can answer with: "raise exception 'CODE'" in the migrations (also codes passed to a helper that raises them) and error answers of the functions */
const sql = Object.values(import.meta.glob("../../supabase/migrations/*.sql", { query: "?raw", import: "default", eager: true }) as Record<string, string>);
const fns = Object.values(import.meta.glob("../../supabase/functions/*/index.ts", { query: "?raw", import: "default", eager: true }) as Record<string, string>);
const serverCodes = () => {
  const out = new Set<string>();
  for (const s of sql) {
    for (const m of s.matchAll(/raise\s+exception\s+'([A-Z][A-Z0-9_]+)/gi)) if (/^[A-Z0-9_]+$/.test(m[1])) out.add(m[1]);
    for (const m of s.matchAll(/_photo_count\([^;]*?'([A-Z][A-Z_]+)'\s*\)/g)) out.add(m[1]);
  }
  for (const s of fns) for (const m of s.matchAll(/\berror: ([^}]+)/g)) for (const c of m[1].matchAll(/"([A-Z][A-Z_]+)"/g)) out.add(c[1]);
  return [...out];
};

describe("server error codes", () => {
  it("finds the codes of the migrations and the functions", () => {
    const codes = serverCodes();
    expect(codes.length).toBeGreaterThan(100);
    expect(codes).toEqual(expect.arrayContaining(["NOT_FOUND", "TEMP_PHOTO_REQUIRED", "UNKNOWN_ACTION", "QTY_CHANGED", "DELETE_FAILED"]));
  });
  it("every code has a plain message in both languages, without the code itself", () => {
    const bad = serverCodes().filter((c) => {
      const ar = errorText(new Error(`${c}:x`), "ar"); const en = errorText(new Error(c), "en");
      return errorCode(new Error(c)) !== c || ar.startsWith("حصل خطأ. حاول") || en.startsWith("Something went wrong") || ar.includes(c) || en.includes(c) || !/[\u0600-\u06FF]/.test(ar);
    });
    expect(bad).toEqual([]);
  });
  it("a code is matched whole: a longer unknown code is not explained with a shorter one's text", () => {
    expect(errorCode(new Error("NOT_FOUND_ANYWHERE"))).toBe("NOT_FOUND_ANYWHERE");
    expect(errorCode(new Error("INVALID_COUNT:hc"))).toBe("INVALID_COUNT");
  });
  it("the photo limit is a setting, so the message names no number", () => {
    expect(errorText(new Error("TOO_MANY_PHOTOS"), "ar")).not.toMatch(/\d/);
  });
});

describe("no answer from the server", () => {
  it("a request stopped by our time limit says the network is slow; its code stays NETWORK for the screens that keep the work", () => {
    for (const e of [new DOMException("signal is aborted without reason", "AbortError"), { message: "AbortError: signal is aborted without reason" }, { name: "StorageUnknownError", message: "The operation was aborted." }]) {
      expect(errorCode(e)).toBe("NETWORK");
      expect(errorText(e, "en")).toMatch(/slow/);
      expect(errorText(e, "ar")).toMatch(/بطيئة/);
    }
  });
  it("no connection at all still says so", () => {
    expect(errorText(new TypeError("Failed to fetch"), "en")).toBe("No internet connection.");
  });
});
