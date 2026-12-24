import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

/* The dictionaries are merged into one object: the same key in two files silently replaces the first text. */
describe("texts", () => {
  it("no key is defined twice in a language, and both languages have the same keys", () => {
    const files = readdirSync("src/lib").filter((f) => /^i18n.*\.tsx?$/.test(f) && !f.includes(".test."));
    const seen: Record<string, string[]> = { ar: [], en: [] };
    for (const f of files) {
      let lang = "";
      for (const line of readFileSync(`src/lib/${f}`, "utf8").split("\n")) {
        const start = /^(?:export )?const (ar|en)(?:[A-Z]\w*)?\b[^=]*= \{/.exec(line); if (start) lang = start[1];
        if (/^}/.test(line)) lang = "";
        if (lang && /^ {2}\w+:/.test(line)) for (const m of line.replace(/"(?:[^"\\]|\\.)*"/g, '""').matchAll(/(\w+): ""/g)) seen[lang].push(m[1]);
      }
    }
    expect(seen.ar.length).toBeGreaterThan(1000);
    for (const l of ["ar", "en"]) expect(seen[l].filter((k, i) => seen[l].indexOf(k) !== i), l).toEqual([]);
    expect([...new Set(seen.ar)].sort()).toEqual([...new Set(seen.en)].sort());
  });
});
