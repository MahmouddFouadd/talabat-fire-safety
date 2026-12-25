import { beforeEach, expect, test, vi } from "vitest";
import type { LocalDraft } from "./auditDrafts";
import type { SnapItem } from "./auditRules";

const db = new Map<string, unknown>(); const full = { on: false }; const written: string[] = [];
vi.mock("idb-keyval", () => ({
  get: async (k: string) => db.get(k), getMany: async (k: string[]) => k.map((x) => db.get(x)),
  set: async (k: string, v: unknown) => { if (full.on && k.includes(":photo:")) throw new Error("QuotaExceededError"); written.push(k); db.set(k, v); },
  del: async (k: string) => { db.delete(k); }, delMany: async (k: string[]) => { k.forEach((x) => db.delete(x)); },
}));
const { auditDraftKey, auditDrafts, draftIsStale, startForm } = await import("./auditDrafts");
beforeEach(() => { db.clear(); full.on = false; written.length = 0; });

const file = (n: string) => new File([n], n, { type: "image/jpeg" });
const draft = (files: File[], value = "pass", saved: string[] = []): Omit<LocalDraft, "at"> =>
  ({ form: { st: { a: { value, note: "n", saved, files } }, notes: "g", fault: true, faultDesc: "d" }, client_id: "c1", base: null });
const item = (id: string, answer: SnapItem["answer"] = "pass_fail", choices: string[] | null = null): SnapItem =>
  ({ id, label_ar: id, label_en: id, answer, choices, unit: null, min: null, max: null, required: true, photo: "optional", note_on_fail: true });

test("the draft key separates people, saved audits, units, templates and faults", () => {
  const keys = [auditDraftKey("p1", { asset: "u" }), auditDraftKey("p2", { asset: "u" }), auditDraftKey("p1", { audit: "x", asset: "u" }),
    auditDraftKey("p1", { asset: "u", template: "t" }), auditDraftKey("p1", { asset: "u", template: "t", fault: "f" })];
  expect(new Set(keys).size).toBe(keys.length);
});

test("answers and photos come back; a photo is written once however often the text changes", async () => {
  const f = file("1.jpg");
  await auditDrafts.save("k", draft([f])); await auditDrafts.save("k", draft([f], "fail"));
  expect(written.filter((k) => k.includes(":photo:"))).toHaveLength(1);
  const d = (await auditDrafts.load("k"))!;
  expect(d.client_id).toBe("c1");
  expect(d.form).toMatchObject({ notes: "g", fault: true, faultDesc: "d", st: { a: { value: "fail", files: [f] } } });
});

test("photos are stored as bytes (Safari refuses files), and the files kept by older versions still open", async () => {
  await auditDrafts.save("k", draft([file("1.jpg")]));
  const id = [...db.keys()].find((k) => k.includes(":photo:"))!;
  expect((db.get(id) as { bytes: unknown }).bytes).toBeInstanceOf(ArrayBuffer);
  const back = async () => { const [f] = (await auditDrafts.load("k"))!.form.st.a.files; return [f.name, f.type, await f.text()]; };
  expect(await back()).toEqual(["1.jpg", "image/jpeg", "1.jpg"]);
  db.set(id, file("old.jpg")); expect(await back()).toEqual(["old.jpg", "image/jpeg", "old.jpg"]);
});

test("a removed photo and a removed draft leave nothing behind, even after a save that was still on its way", async () => {
  await auditDrafts.save("k", draft([file("1.jpg"), file("2.jpg")]));
  await auditDrafts.save("k", draft([]));
  expect([...db.keys()]).toEqual(["k"]);
  void auditDrafts.save("k", draft([file("3.jpg")])); await auditDrafts.remove("k");
  expect(db.size).toBe(0);
});

test("no space for a photo: the answers are kept and the failure is reported", async () => {
  full.on = true;
  await expect(auditDrafts.save("k", draft([file("1.jpg")]))).rejects.toThrow("Quota");
  expect((await auditDrafts.load("k"))!.form.st.a).toMatchObject({ value: "pass", files: [] });
});

test("the form opens with the device's answers over the server's; photos added on the server meanwhile are kept", () => {
  const server = { answers: [{ item_id: "a", value: "fail", note: null, photos: ["s1", "s2"] }, { item_id: "b", value: "2", note: null, photos: [] }], notes: "srv", updated_at: "t2" };
  const d: LocalDraft = { ...draft([], "pass", ["s1"]), base: "t2", at: 1 };
  const items = [item("a"), item("b", "number")];
  expect(startForm(items, server, null).st.a).toMatchObject({ value: "fail", saved: ["s1", "s2"] });
  expect(startForm(items, server, d)).toMatchObject({ notes: "g", st: { a: { value: "pass", saved: ["s1"] }, b: { value: "2" } } });   // s2 was removed on purpose
  const old = { ...d, base: "t1" };
  expect([draftIsStale(null, "t2"), draftIsStale(d, "t2"), draftIsStale(old, "t2")]).toEqual([false, false, true]);
  expect(startForm(items, server, old).st.a.saved).toEqual(["s1", "s2"]);
});

test("an answer the template no longer offers is asked again", () => {
  const d: LocalDraft = { ...draft([], "old choice"), at: 1 };
  expect(startForm([item("a", "choice", ["x", "y"])], undefined, d).st.a.value).toBe("");
  expect(startForm([item("a", "text")], undefined, d).st.a.value).toBe("old choice");
});
