import { describe, expect, it } from "vitest";
// @ts-expect-error plain JS module of the Cloudflare Worker
import worker, { rescueScript, resolveUnit } from "../../worker/index.js";

const ID = "a0000001-0000-4000-8000-000000000000";
const HOST = "https://talabat-maintenan.mafsm1133.workers.dev";
const assets = { fetch: async (r: Request) => new Response(`asset ${new URL(r.url).pathname}`, { headers: { "Content-Type": new URL(r.url).pathname.startsWith("/assets/") ? "text/html" : "text/plain" } }) };
const run = (path: string, APP_URL?: string) => worker.fetch(new Request(`${HOST}${path}`), { ASSETS: assets, APP_URL });

describe("QR resolver /u/<unit id> (worker/index.js)", () => {
  it("redirects a unit id to the app's unit page on the same address", async () => {
    const r = await run(`/u/${ID}`);
    expect(r.status).toBe(302);
    expect(r.headers.get("Location")).toBe(`${HOST}/#/asset/${ID}`);
    expect(r.headers.get("Cache-Control")).toBe("no-store");
  });
  it("follows APP_URL, so the app can move without reprinting labels", async () => {
    expect((await run(`/u/${ID}`, "https://maintenance.example.com")).headers.get("Location")).toBe(`https://maintenance.example.com/#/asset/${ID}`);
    expect((await run(`/u/${ID}`, "https://maintenance.example.com/app/")).headers.get("Location")).toBe(`https://maintenance.example.com/app/#/asset/${ID}`);
  });
  it("ignores an unsafe or broken APP_URL", async () => {
    expect((await run(`/u/${ID}`, "http://plain.example.com")).headers.get("Location")).toBe(`${HOST}/#/asset/${ID}`);
    expect((await run(`/u/${ID}`, "javascript:alert(1)")).headers.get("Location")).toBe(`${HOST}/#/asset/${ID}`);
    expect((await run(`/u/${ID}`, "not a url")).headers.get("Location")).toBe(`${HOST}/#/asset/${ID}`);
  });
  it("accepts upper case and a trailing slash, answers lower case", async () => {
    expect((await run(`/u/${ID.toUpperCase()}/`)).headers.get("Location")).toBe(`${HOST}/#/asset/${ID}`);
  });
  it("anything that is not exactly /u/<uuid> is a 404 (no open redirect, no data)", async () => {
    for (const p of ["/u", "/u/", "/u/123", "/u/DS5-RE1", `/u/${ID}/x`, `/u/${ID}x`, "/u/%2F%2Fevil.com", "/u//evil.com"]) {
      const r = await run(p);
      expect(r.status, p).toBe(404);
      expect(r.headers.get("Location"), p).toBeNull();
    }
  });
  it("the not-found page is readable in both languages and links to the app only", async () => {
    const r = await run("/u/abc", "https://maintenance.example.com/app/");
    expect(r.status).toBe(404);
    expect(r.headers.get("Content-Type")).toContain("text/html");
    expect(r.headers.get("Cache-Control")).toBe("no-store");
    const html = await r.text();
    expect(html).toContain("الكود ده مش صحيح"); expect(html).toContain("This code is not valid");
    expect([...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1])).toEqual(["https://maintenance.example.com/app/"]);
    const evil = await (await run('/u/"><script>alert(1)</script>')).text();
    expect(evil).not.toContain("<script");
    expect((await run("/assets/missing.js")).headers.get("Content-Type")).toContain("text/plain");   // a missing chunk stays plain
  });
  it("devices with the old saved app: its script address under /u/ answers with a script that opens the unit page", async () => {
    const r = await run("/u/assets/index-DEvjPvjx.js");
    expect(r.status).toBe(200);
    expect(r.headers.get("Content-Type")).toContain("text/javascript");
    expect(r.headers.get("Cache-Control")).toBe("no-store");
    const opens = (script: string, pathname: string) => { let to = ""; new Function("location", script)({ pathname, replace: (x: string) => { to = x; } }); return to; };
    const js = await r.text();
    expect(opens(js, `/u/${ID}`)).toBe(`${HOST}/#/asset/${ID}`);
    expect(opens(js, `/u/${ID.toUpperCase()}/`)).toBe(`${HOST}/#/asset/${ID}`);
    for (const p of ["/u/123", "/u//evil.com", `/u/${ID}x`]) expect(opens(js, p), p).toBe(`${HOST}/`);      // never another site
    expect(opens(rescueScript("https://maintenance.example.com"), `/u/${ID}`)).toBe(`https://maintenance.example.com/#/asset/${ID}`);
    for (const p of ["/u/assets/vendor-B7WD19wb.js", "/u/assets/index-x.css", "/u/assets/index-a/b.js", "/u/registerSW.js"]) expect((await run(p)).status, p).toBe(404);
  });
  it("leaves every other path to the static site, as before", async () => {
    expect(await (await run("/")).text()).toBe("asset /");
    expect((await run("/assets/missing.js")).status).toBe(404);   // a missing chunk is still a real 404
  });
  it("resolveUnit reads only the path (query and hash are ignored)", () => {
    expect(resolveUnit(new URL(`${HOST}/u/${ID}?x=1#y`), undefined)).toBe(`${HOST}/#/asset/${ID}`);
  });
});

import { ALL_ELEMENTS, PLATE_SPEC, defaultTemplateOf, assetIdFromQr, elementText, pageSize, presetSpec, qrModuleMm, qrUrl, specProblems, specWarnings, type LabelSpec } from "./labelSpec";
describe("QR text and parsing (src/lib/labelSpec.ts)", () => {
  it("the QR holds only the resolver and the unit id", () => {
    expect(qrUrl(HOST, ID)).toBe(`${HOST}/u/${ID}`);
    expect(qrUrl(`${HOST}/`, ID)).toBe(`${HOST}/u/${ID}`);
  });
  it("reads the unit id from any form, any domain", () => {
    for (const s of [`${HOST}/u/${ID}`, `https://qr.example.com/u/${ID}`, `https://old.example.com/#/asset/${ID}`, `https://x.dev/app/#/asset/${ID}?a=1`, ID, ` ${ID.toUpperCase()} `])
      expect(assetIdFromQr(s), s).toBe(ID);
  });
  it("refuses anything without a whole unit id", () => {
    for (const s of ["", "DS5-RE1", `${HOST}/u/123`, `${HOST}/u/${ID}x`, `x${ID}`]) expect(assetIdFromQr(s), s).toBeNull();
  });
});

const codes = (s: LabelSpec) => specProblems(s).map((p) => p.code + (p.el ? `:${p.el}` : ""));
const withEl = (s: LabelSpec, id: string, patch: object): LabelSpec => ({ ...s, elements: s.elements.map((e) => (e.id === id ? { ...e, ...patch } : e)) });
describe("label templates: only genuine limits (src/lib/labelSpec.ts)", () => {
  it("every ready-made size is valid and readable", () => {
    for (const k of ["plate", "a4_3x7", "a5_2x4", "thermal_50x30", "thermal_100x70", "thermal_100x150"] as const) expect(codes(presetSpec(k)), k).toEqual([]);
  });
  it("no arbitrary size limit: a tiny 12 × 12 mm label and a 1 m wide banner are both accepted when they fit", () => {
    const tiny: LabelSpec = { ...presetSpec("thermal_50x30"), page: { ...presetSpec("thermal_50x30").page, w: 12, h: 12 },
      label: { ...presetSpec("thermal_50x30").label, w: 12, h: 12, padding: 0 }, elements: [{ id: "qr", show: true, x: 0, y: 0, w: 12, h: 12 }] };
    expect(codes(tiny)).toEqual([]);
    const banner = { ...presetSpec("thermal_100x70"), page: { ...presetSpec("thermal_100x70").page, w: 1000, h: 300 }, label: { ...presetSpec("thermal_100x70").label, w: 1000, h: 300 } };
    expect(codes(banner)).toEqual([]);
  });
  it("the grid must fit the page minus the margins and the printer's non-printable edge", () => {
    expect(codes({ ...PLATE_SPEC, label: { ...PLATE_SPEC.label, cols: 3 } })[0]).toBe("fit_w");
    expect(codes({ ...PLATE_SPEC, label: { ...PLATE_SPEC.label, rows: 4 } })[0]).toBe("fit_h");
    expect(codes({ ...PLATE_SPEC, page: { ...PLATE_SPEC.page, printer_margin: 20 } })).toContain("fit_w");
  });
  it("the PDF page limit (5080 mm) is the only upper bound", () => {
    expect(codes({ ...PLATE_SPEC, page: { ...PLATE_SPEC.page, preset: "custom", w: 5081 } })).toContain("page_too_large");
  });
  it("elements stay inside the label; the QR stays square, clear of other elements and readable", () => {
    expect(codes(withEl(PLATE_SPEC, "title", { w: 200 }))).toContain("element_outside:title");
    expect(codes(withEl(PLATE_SPEC, "qr", { h: 20 }))).toContain("qr_square:qr");
    expect(codes(withEl(PLATE_SPEC, "logo", { x: 50, y: 40 }))).toContain("qr_overlap:logo");
    expect(codes(withEl(PLATE_SPEC, "qr", { w: 8, h: 8 }))).toContain("qr_small:qr");
    expect(codes(withEl(PLATE_SPEC, "title", { show: false, w: 999 }))).toEqual([]);           // hidden elements are not checked
  });
  it("the readability limit comes from the real code: module size = QR size / modules of the longest address", () => {
    const m = qrModuleMm(28, HOST);
    expect(m).toBeGreaterThan(0.4);
    expect(qrModuleMm(10, HOST)).toBeLessThan(0.25);
  });
  it("warnings never block: tight QR, no QR, office printer edge below 3 mm", () => {
    expect(specWarnings(withEl(PLATE_SPEC, "qr", { show: false })).map((w) => w.code)).toContain("no_qr");
    expect(specWarnings({ ...PLATE_SPEC, page: { ...PLATE_SPEC.page, printer_margin: 0 } }).map((w) => w.code)).toContain("printer_edge");
  });
  it("landscape swaps the paper of a preset; custom keeps the numbers", () => {
    expect(pageSize("A4", "landscape", 0, 0)).toEqual([297, 210]);
    expect(pageSize("custom", "landscape", 100, 70)).toEqual([100, 70]);
  });
  it("element text comes from the unit and the catalog (no fixed names)", () => {
    const u = { id: ID, store_code: "DS5", store_name: "Lebanon Square", category: "plumbing", type_code: "PUMP", number: 2, label: "PUMP-2", name: null,
      type_name_ar: "طلمبة", type_name_en: "Pump", dept_name_ar: "السباكة", dept_name_en: "Plumbing" };
    expect(elementText("title", u, "en", 1)).toBe("DS5 - PUMP2");
    expect(elementText("type", u, "ar", 1)).toBe("طلمبة");
    expect(elementText("department", u, "en", 1)).toBe("Plumbing");
    expect(ALL_ELEMENTS.length).toBe(10);
  });
  it("a room without its own name prints the catalog's Arabic name on an Arabic label; codes and English stay", () => {
    const u = { id: ID, store_code: "DS5", store_name: "Lebanon Square", category: "refrigeration", type_code: "WC", number: 1, label: "WC-1", name: null, type_name_ar: "غرفة تبريد", type_name_en: "Walk-in cooler" };
    expect(elementText("title", u, "ar", 1)).toBe("DS5 - غرفة تبريد");
    expect(elementText("name", u, "ar", 2)).toBe("غرفة تبريد 1");
    expect(elementText("title", u, "en", 1)).toBe("DS5 - Walk in Chiller");
    expect(elementText("name", { ...u, type_name_ar: null }, "ar", 1)).toBe("Walk in Chiller");
    expect(elementText("name", { ...u, name: "غرفة الألبان" }, "ar", 1)).toBe("غرفة الألبان");
    expect(elementText("name", { ...u, type_code: "RE", type_name_ar: "تلاجة تبريد" }, "ar", 1)).toBe("RE1");
    expect(elementText("name", { ...u, type_code: "AC", type_name_ar: "تكييف" }, "ar", 1)).toBe("AC 1");
  });
});

describe("default template of a unit", () => {
  const parents: Record<string, string | null> = { WC: "COLD", COLD: "ROOMS", ROOMS: null, RE: null };
  const parentOf = (c: string) => parents[c] ?? null;
  const defs = { dept: { refrigeration: "dept-t" }, type: { ROOMS: "rooms-t", WC: "wc-t" } };
  it("takes the type's own default first", () => expect(defaultTemplateOf({ type_code: "WC", category: "refrigeration" }, defs, parentOf)).toBe("wc-t"));
  it("else the nearest category above", () => expect(defaultTemplateOf({ type_code: "COLD", category: "refrigeration" }, defs, parentOf)).toBe("rooms-t"));
  it("else the department", () => expect(defaultTemplateOf({ type_code: "RE", category: "refrigeration" }, defs, parentOf)).toBe("dept-t"));
  it("else none (the general default)", () => expect(defaultTemplateOf({ type_code: "AC", category: "ac" }, defs, parentOf)).toBeNull());
  it("a loop in the tree does not hang", () => expect(defaultTemplateOf({ type_code: "X", category: "ac" }, { dept: {}, type: {} }, (c) => (c === "X" ? "Y" : "X"))).toBeNull());
});
