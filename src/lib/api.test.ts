import { beforeEach, describe, expect, it, vi } from "vitest";

const rpcMock = vi.fn();
vi.mock("./supabase", async (orig) => ({ ...(await orig<typeof import("./supabase")>()), supabase: { rpc: (...a: unknown[]) => rpcMock(...a) } }));
vi.mock("./auth", () => ({ reportSessionExpired: () => undefined }));
import { fetchAll, logEvent } from "./api";
import { timeoutMs } from "./supabase";

describe("requests", () => {
  beforeEach(() => rpcMock.mockReset());
  it("sending a photo gets a longer time limit than other requests", () => {
    expect(timeoutMs()).toBe(20_000);
    expect(timeoutMs({ method: "POST", body: "{}" })).toBe(20_000);
    expect(timeoutMs({ method: "POST", body: new FormData() })).toBe(120_000);
    expect(timeoutMs({ method: "POST", body: new Blob(["x"]) })).toBe(120_000);
  });
  it("logEvent fails when the server did not write the row", async () => {
    rpcMock.mockResolvedValueOnce({ data: null, error: { message: "NOT_AUTHORIZED" } });
    await expect(logEvent("export_backup", {})).rejects.toMatchObject({ message: "NOT_AUTHORIZED" });
    rpcMock.mockResolvedValueOnce({ data: null, error: null });
    await expect(logEvent("export_backup", {})).resolves.toBeUndefined();
  });
  it("fetchAll reads past the 1000 rows one request returns, and stops at an error", async () => {
    const all = Array.from({ length: 2300 }, (_, i) => i);
    expect(await fetchAll<number>((a, z) => Promise.resolve({ data: all.slice(a, z + 1), error: null }))).toHaveLength(2300);
    await expect(fetchAll((a) => Promise.resolve(a ? { data: null, error: new Error("x") } : { data: all.slice(0, 1000), error: null }))).rejects.toThrow("x");
  });
});
