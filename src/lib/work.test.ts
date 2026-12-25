import { beforeEach, expect, test, vi } from "vitest";

/* the device: a map that copies what it is given, as IndexedDB does */
const db = new Map<string, unknown>(); const full = { on: false };
const copy = (v: unknown): unknown => (v instanceof ArrayBuffer ? v : Array.isArray(v) ? v.map(copy) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, copy(x)])) : v);
const put = (k: string, v: unknown) => { if (full.on) throw new Error("QuotaExceededError"); db.set(k, copy(v)); };
vi.mock("idb-keyval", () => ({
  get: async (k: string) => copy(db.get(k)), getMany: async (l: string[]) => l.map((k) => copy(db.get(k))), keys: async () => [...db.keys()],
  set: async (k: string, v: unknown) => put(k, v), del: async (k: string) => { db.delete(k); }, delMany: async (l: string[]) => { l.forEach((k) => db.delete(k)); },
  promisifyRequest: async (x: unknown) => x,
  createStore: () => async (_: string, f: (s: unknown) => unknown) => f({ get: (k: string) => copy(db.get(k)), put: (v: unknown, k: string) => put(k, v), delete: (k: string) => db.delete(k), transaction: {} }),
}));
/* the server */
type Reply = { data?: unknown; error?: { message: string; code?: string } | null };
const calls: { fn: string; p: Record<string, unknown> }[] = []; const replies: Reply[] = []; const uploads: string[] = []; const uploadErrors: unknown[] = [];
const net = { message: "TypeError: Failed to fetch" };
vi.mock("./supabase", () => ({ supabase: { rpc: async (fn: string, a: { p: Record<string, unknown> }) => { calls.push({ fn, p: a.p ?? a }); return { data: { id: "r1" }, error: null, ...replies.shift() }; } } }));
vi.mock("./maint", () => ({ currentStore: async () => "TMS_01" }));
vi.mock("./photos", () => {
  let n = 0;
  return { newId: () => `id${++n}`, shrinkImage: async (f: Blob) => f, removePhotos: async () => undefined,
    putPhoto: async (path: string) => { const e = uploadErrors.shift(); if (e) throw e; uploads.push(path); } };
});
const { askReopen, canReopen, draftKey, enqueueWork, flushWork, isRefusal, listWork, reopenWork, sweepPhotos, takeWanted, workDrafts } = await import("./work");

const photo = (n: string) => new File([n], n, { type: "image/jpeg" });
const key = draftKey("me", "repair", "f1");
const work = (o: object = {}) => ({ owner: "me", kind: "repair" as const, draft: key, open: "/faults/f1", group: "fault:f1", place: { label: "x", asset: "a1", store: "TMS_01" }, body: { fault_id: "f1", notes: "done" }, fields: { notes: "done" }, ...o });
const photosKept = () => [...db.keys()].filter((k) => k.startsWith("workphoto:"));
beforeEach(() => { db.clear(); full.on = false; calls.length = replies.length = uploads.length = uploadErrors.length = 0; });

test("a draft comes back with its photos; a removed photo leaves nothing behind", async () => {
  const [a, b] = [photo("a.jpg"), photo("b.jpg")];
  await workDrafts.save(key, "me", { notes: "x" }, { photos: [a, b] });
  await workDrafts.save(key, "me", { notes: "xy" }, { photos: [b] });
  expect(photosKept()).toHaveLength(1);
  const d = (await workDrafts.load<{ notes: string }>(key))!;
  expect(d.fields.notes).toBe("xy"); expect(d.files.photos.map((f) => f.name)).toEqual(["b.jpg"]);
  await workDrafts.remove(key); expect(db.size).toBe(0);
});

test("saving moves the draft to the queue, and sending empties the device", async () => {
  await workDrafts.save(key, "me", { notes: "done" }, { photos: [photo("a.jpg")] });
  const { item } = await enqueueWork(work(), { photos: (await workDrafts.load(key))!.files.photos });
  expect(await workDrafts.load(key)).toBeNull(); expect(await listWork("me")).toHaveLength(1); expect(await listWork("other")).toHaveLength(0);
  const r = await flushWork("me");
  expect(r.sent).toBe(1); expect(r.results[item.id].id).toBe("r1"); expect(db.size).toBe(0);
  expect(calls[0]).toMatchObject({ fn: "submit_work", p: { client_id: item.id, kind: "repair", body: { fault_id: "f1", notes: "done", photos: uploads } } });
});

test("a lost answer is sent again with the same id and the same photos, not uploaded twice", async () => {
  const { item } = await enqueueWork(work(), { photos: [photo("a.jpg"), photo("b.jpg")] });
  uploadErrors.push(null, net);
  expect((await flushWork("me")).failed).toBe(1); expect(uploads).toHaveLength(1); expect(calls).toHaveLength(0);
  replies.push({ data: null, error: net });
  await flushWork("me"); expect(uploads).toHaveLength(2);
  expect(canReopen((await listWork("me"))[0])).toBe(false);          // it may be on the server already
  await flushWork("me");
  expect(uploads).toHaveLength(2); expect(calls.map((c) => c.p.client_id)).toEqual([item.id, item.id]);
  expect((calls[1].p.body as { photos: string[] }).photos).toEqual((calls[0].p.body as { photos: string[] }).photos); expect(db.size).toBe(0);
});

test("a refusal waits for the person and holds back what follows it, not other work", async () => {
  await enqueueWork(work(), {}); await enqueueWork(work({ kind: "faultnote", draft: draftKey("me", "faultnote", "f1") }), {});
  await enqueueWork(work({ group: "fault:f2", draft: draftKey("me", "repair", "f2") }), {});
  replies.push({ data: null, error: { message: "FAULT_CLOSED", code: "P0001" } });
  expect(await flushWork("me")).toMatchObject({ sent: 1, failed: 1 }); expect(calls).toHaveLength(2);
  await flushWork("me"); expect(calls).toHaveLength(2);              // not by itself
  const [no] = await listWork("me"); expect(no).toMatchObject({ refused: true, lastError: "FAULT_CLOSED" });
  expect(await flushWork("me", { manual: true })).toMatchObject({ sent: 2, failed: 0 });
});

test("refused work opens again as its draft, unless a newer one is there", async () => {
  await enqueueWork(work(), { photos: [photo("a.jpg")] });
  replies.push({ data: null, error: { message: "FAULT_CLOSED", code: "P0001" } }); await flushWork("me");
  const [it] = await listWork("me");
  await workDrafts.save(key, "me", { notes: "newer" }, {}); expect(await reopenWork(it)).toBe(false); expect(await listWork("me")).toHaveLength(1);
  await workDrafts.remove(key); expect(await reopenWork(it)).toBe(true);
  expect(await listWork("me")).toHaveLength(0); expect((await workDrafts.load<{ notes: string }>(key))).toMatchObject({ fields: { notes: "done" }, files: { photos: [{ name: "a.jpg" }] } });
});

test("another person signing in stops the sending", async () => {
  await enqueueWork(work(), {}); await flushWork("me", { mine: () => false });
  expect(calls).toHaveLength(0); expect(await listWork("me")).toHaveLength(1);
});

test("signed out while the photos go up: nothing is saved under another name, and the work is not marked as refused", async () => {
  await enqueueWork(work(), { photos: [photo("a.jpg")] });
  await flushWork("me", { mine: () => uploads.length === 0 });
  expect(uploads).toHaveLength(1); expect(calls).toHaveLength(0);
  expect((await listWork("me"))[0]).toMatchObject({ refused: false, attempts: 0 });
  await flushWork("me"); expect(calls).toHaveLength(1); expect(calls[0].p.staff_id).toBe("me"); expect(uploads).toHaveLength(1);
});

test("refused, tried again by hand and the answer lost: it may be saved, so it cannot be opened, and it is sent again by itself", async () => {
  await enqueueWork(work(), {}); const no = { data: null, error: { message: "FAULT_CLOSED", code: "P0001" } };
  replies.push(no); await flushWork("me"); replies.push({ data: null, error: net }); await flushWork("me", { manual: true });
  const [i] = await listWork("me"); expect(i.refused).toBe(false); expect(canReopen(i)).toBe(false); expect(await reopenWork(i)).toBe(false);
  expect((await flushWork("me")).sent).toBe(1);
});

test("work asked to open stays in the list until its form really shows", async () => {
  await enqueueWork(work(), {}); const [i] = await listWork("me");
  expect(await askReopen(i)).toBe(true); expect(await listWork("me")).toHaveLength(1); expect(await workDrafts.load(key)).toBeNull();
  await takeWanted(key); expect(await listWork("me")).toHaveLength(0); expect(await workDrafts.load(key)).not.toBeNull();
});

test("a photo that waiting work still needs is not removed with another copy of its draft", async () => {
  const f = photo("a.jpg"); await workDrafts.save(key, "me", {}, { photos: [f] }); const draft = db.get(key);
  await enqueueWork(work(), { photos: [f] }); db.set(key, draft);      // a second tab wrote its draft once more
  await workDrafts.remove(key); expect(photosKept()).toHaveLength(1); expect((await flushWork("me")).sent).toBe(1); expect(photosKept()).toHaveLength(0);
});

test("two sends at the same moment send once", async () => {
  const { item } = await enqueueWork(work(), {});
  await Promise.all([flushWork("me"), flushWork("me", { only: item.id }), flushWork("me", { manual: true })]);
  expect(calls).toHaveLength(1);
});

test("a server without migration 43 gets the function it knows", async () => {
  const { item } = await enqueueWork(work({ kind: "checklist", body: { client_id: "audit-1", answers: [] } }), {});
  replies.push({ data: null, error: { message: "Could not find the function", code: "PGRST202" } });
  expect((await flushWork("me")).sent).toBe(1); expect(calls[1]).toMatchObject({ fn: "save_checklist_audit", p: { client_id: "audit-1", submit: true } }); expect(item.id).not.toBe("audit-1");
});

test("no room on the device: said, and nothing pretends to be kept", async () => {
  full.on = true;
  await expect(workDrafts.save(key, "me", {}, { photos: [photo("a.jpg")] })).rejects.toThrow("STORAGE_FULL");
  expect((await enqueueWork(work(), {})).kept).toBe(false);
});

test("a photo used again after its record was removed is written again", async () => {
  const f = photo("a.jpg"); await workDrafts.save(key, "me", {}, { photos: [f] }); await workDrafts.remove(key);
  await workDrafts.save(key, "me", {}, { photos: [f] }); expect((await workDrafts.load(key))!.files.photos).toHaveLength(1);
});

test("only photos nobody points to are swept", async () => {
  await workDrafts.save(key, "me", {}, { photos: [photo("a.jpg")] });
  db.set("workphoto:1000-old", {}); db.set(`workphoto:${Date.now()}-new`, {});
  await sweepPhotos(); expect(photosKept()).toHaveLength(2); expect(db.has("workphoto:1000-old")).toBe(false);
});

test("what counts as a refusal", () => {
  for (const e of [{ message: "NOT_AUTHORIZED", code: "P0001" }, new Error("PHOTO_UNREADABLE"), { message: "null value", code: "23502" }]) expect(isRefusal(e)).toBe(true);
  for (const e of [net, { message: "JWT expired", code: "PGRST301" }, { message: "too many", statusCode: "429" }, { message: "canceling statement", code: "57014" }, { message: "bad gateway", status: 502 }]) expect(isRefusal(e)).toBe(false);
});
