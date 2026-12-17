import { describe, expect, it } from "vitest";
// @ts-expect-error plain JS module of the Cloudflare Worker
import worker, { resolveUnit } from "../../worker/index.js";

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
  it("leaves every other path to the static site, as before", async () => {
    expect(await (await run("/")).text()).toBe("asset /");
    expect((await run("/assets/missing.js")).status).toBe(404);   // a missing chunk is still a real 404
  });
  it("resolveUnit reads only the path (query and hash are ignored)", () => {
    expect(resolveUnit(new URL(`${HOST}/u/${ID}?x=1#y`), undefined)).toBe(`${HOST}/#/asset/${ID}`);
  });
});

import { assetIdFromQr, qrUrl, specProblem, PLATE_SPEC } from "./labelSpec";
describe("QR text and parsing (src/lib/labels.ts)", () => {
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
  it("the built-in plate template is valid; sizes are checked like the database", () => {
    expect(specProblem(PLATE_SPEC)).toBeNull();
    expect(specProblem({ ...PLATE_SPEC, qr: 8 })).toBe("qr");
    expect(specProblem({ ...PLATE_SPEC, cols: 3 })).toBe("fit_w");
    expect(specProblem({ ...PLATE_SPEC, rows: 4 })).toBe("fit_h");
    expect(specProblem({ ...PLATE_SPEC, page_w: 200 })).toBe("page");
    expect(specProblem({ ...PLATE_SPEC, page: "custom", page_w: 100, page_h: 70, label_w: 100, label_h: 70, cols: 1, rows: 1, gap: 0, margin: 0, qr: 40 })).toBeNull();
  });
});
