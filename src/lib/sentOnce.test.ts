import { describe, expect, it, vi } from "vitest";
vi.mock("./supabase", () => ({ supabase: {} }));
import { firstVersionKept, printOf } from "./sentOnce";

const photo = (name: string, date = 1) => new File(["x"], name, { lastModified: date });
describe("a repeated send", () => {
  it("the same content is simply saved; a changed one is not", () => {
    const first = printOf(["fan"], [photo("a.jpg")]);
    expect(firstVersionKept(true, first, printOf(["fan"], [photo("a.jpg")]))).toBe(false);
    expect(firstVersionKept(true, first, printOf(["fan and gas"], [photo("a.jpg")]))).toBe(true);
    expect(firstVersionKept(true, first, printOf(["fan"], [photo("a.jpg"), photo("b.jpg")]))).toBe(true);
  });
  it("a new record is never questioned, and an unknown earlier send always is", () => {
    expect(firstVersionKept(false, "x", "y")).toBe(false); expect(firstVersionKept(undefined, "x", "y")).toBe(false);
    expect(firstVersionKept(true, null, "y")).toBe(true);
  });
});
