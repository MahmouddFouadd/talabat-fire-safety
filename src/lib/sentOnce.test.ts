import { describe, expect, it } from "vitest";
import { printOf } from "./sentOnce";

const photo = (name: string, date = 1) => new File(["x"], name, { lastModified: date });
describe("what a form says", () => {
  it("is the same for the same content, also after the app was closed, and differs after a change", () => {
    const first = printOf(["fan"], [photo("a.jpg")]);
    expect(printOf(["fan"], [photo("a.jpg")])).toBe(first);
    expect(printOf(["fan and gas"], [photo("a.jpg")])).not.toBe(first);
    expect(printOf(["fan"], [photo("a.jpg"), photo("b.jpg")])).not.toBe(first);
  });
});
