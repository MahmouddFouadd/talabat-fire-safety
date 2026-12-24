import { beforeEach, describe, expect, it, vi } from "vitest";
const db = vi.hoisted(() => new Map<string, unknown>());
const rpc = vi.hoisted(() => vi.fn());
vi.mock("idb-keyval", () => ({ get: async (k: string) => db.get(k), set: async (k: string, v: unknown) => { db.set(k, v); }, del: async (k: string) => { db.delete(k); }, keys: async () => [...db.keys()] }));
vi.mock("./supabase", () => ({ supabase: { rpc } }));
import { drafts, enqueue, flushOutbox, listOutbox, refused, type InspectionPayload, type OutboxItem } from "./offline";

const item = (id: string, owner = "me", store = "DS1", lastError?: string): OutboxItem =>
  ({ payload: { client_id: id, store_code: store } as InspectionPayload, owner, queuedAt: Date.now() - 1000, attempts: 0, storeName: store, lastError });
const ok = (id: string) => ({ data: { id, code: `INS-${id}`, overall: "ok", issues: [], replayed: false }, error: null });
const sent = () => rpc.mock.calls.map((c) => (c[1] as { p: { client_id: string } }).p.client_id);

beforeEach(() => { db.clear(); rpc.mockReset(); vi.stubGlobal("navigator", { onLine: true }); });

describe("the send queue", () => {
  it("sends only the owner's inspections and never twice at once", async () => {
    await enqueue(item("a")); await enqueue(item("b", "other"));
    rpc.mockImplementation(async (_f, x) => ok(x.p.client_id));
    const [r1, r2] = await Promise.all([flushOutbox("me"), flushOutbox("me")]);
    expect(sent()).toEqual(["a"]); expect(r1).toBe(r2); expect(r1.results.a.code).toBe("INS-a");
    expect((await listOutbox("other")).length).toBe(1);
  });
  it("keeps an inspection whose connection was lost, and one refused by the server", async () => {
    await enqueue(item("a")); await enqueue(item("b", "me", "DS2"));
    rpc.mockResolvedValueOnce({ data: null, error: { message: "TypeError: Failed to fetch" } }).mockResolvedValueOnce({ data: null, error: { message: "COUNT_MISMATCH:p6:6" } });
    expect(await flushOutbox("me")).toMatchObject({ sent: 0, failed: 2 });
    expect((await listOutbox("me")).map((o) => [o.payload.client_id, refused(o)])).toEqual([["a", false], ["b", true]]);
  });
  it("stops when somebody else is signed in now", async () => {
    await enqueue(item("a")); await enqueue(item("b", "me", "DS2"));
    let me = true; rpc.mockImplementation(async (_f, x) => { me = false; return ok(x.p.client_id); });
    await flushOutbox("me", { mine: () => me });
    expect(sent().length).toBe(1); expect((await listOutbox("me")).length).toBe(1);
  });
  it("a duplicate of the week is sent again only when the person asks", async () => {
    await enqueue(item("a", "me", "DS1", "DUPLICATE_WEEK")); rpc.mockImplementation(async (_f, x) => ok(x.p.client_id));
    await flushOutbox("me"); expect(sent()).toEqual([]);
    await flushOutbox("me", { manual: true }); expect(sent()).toEqual(["a"]);
  });
  it("after a week it is never sent again, by hand or not: the server would save it as this week's", async () => {
    await enqueue({ ...item("a", "me", "DS1", "DUPLICATE_WEEK"), queuedAt: Date.now() - 8 * 86400_000 }); rpc.mockImplementation(async (_f, x) => ok(x.p.client_id));
    expect(await flushOutbox("me", { manual: true })).toMatchObject({ sent: 0, failed: 1 }); expect(sent()).toEqual([]);
  });
  it("a lost connection does not hide an earlier refusal", async () => {
    await enqueue(item("a", "me", "DS1", "DUPLICATE_WEEK")); rpc.mockResolvedValue({ data: null, error: { message: "TypeError: Failed to fetch" } });
    await flushOutbox("me", { manual: true }); expect((await listOutbox("me"))[0].lastError).toBe("DUPLICATE_WEEK");
  });
  it("removes only the draft of the sent inspection", async () => {
    await drafts.save({ payload: item("new").payload, step: 0, owner: "me", updatedAt: 0 }); await enqueue(item("a"));
    rpc.mockImplementation(async (_f, x) => ok(x.p.client_id)); await flushOutbox("me");
    expect((await drafts.get("me", "DS1"))?.payload.client_id).toBe("new");
  });
  it("an ended session or a gateway page is not a refusal", () => {
    for (const e of ["JWT expired", "NOT_AUTHENTICATED", "Unexpected token '<'", "502 Bad Gateway", "The operation timed out", undefined]) expect(refused({ lastError: e })).toBe(false);
    for (const e of ["DUPLICATE_WEEK", "STORE_NOT_ASSIGNED"]) expect(refused({ lastError: e })).toBe(true);
  });
});
