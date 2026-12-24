import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const up = vi.fn(); const remove = vi.fn(async () => ({}));
vi.mock("./supabase", () => ({ supabase: { storage: { from: () => ({ upload: up, remove }) } } }));
import { discardPhotos, newAddresses, shrinkImage, uploadPhotos } from "./photos";

const photo = () => new Blob(["original with GPS"], { type: "image/jpeg" });
let bitmap: () => Promise<unknown>; let element = false; let encoded: Blob | null;
beforeEach(() => {
  up.mockReset().mockResolvedValue({ error: null }); remove.mockClear();
  bitmap = async () => ({ width: 3200, height: 1600, close() { /* nothing to free */ } }); element = false; encoded = new Blob(["small"], { type: "image/jpeg" });
  vi.stubGlobal("createImageBitmap", () => bitmap());
  vi.stubGlobal("Image", class { naturalWidth = 100; naturalHeight = 50; onload?: () => void; onerror?: () => void; set src(_: string) { setTimeout(() => (element ? this.onload?.() : this.onerror?.()), 0); } });
  vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => ({ drawImage() { /* no pixels in this test */ } }), toBlob: (cb: (b: Blob | null) => void) => cb(encoded) }) });
});
afterEach(() => vi.unstubAllGlobals());

describe("a photo is never uploaded as it came from the camera", () => {
  it("re-encodes; when one way of reading fails it tries the other", async () => {
    expect(await shrinkImage(photo())).toBe(encoded);
    bitmap = async () => { throw new Error("not supported"); }; element = true;
    expect(await shrinkImage(photo())).toBe(encoded);
    vi.stubGlobal("createImageBitmap", undefined);
    expect(await shrinkImage(photo())).toBe(encoded);
  });
  it("refuses a photo that cannot be read or re-encoded, and uploads nothing", async () => {
    bitmap = async () => { throw new Error("broken"); };
    await expect(shrinkImage(photo())).rejects.toThrow("PHOTO_UNREADABLE");
    await expect(uploadPhotos("DS1", "a", [photo()])).rejects.toThrow("PHOTO_UNREADABLE");
    bitmap = async () => ({ width: 10, height: 10 }); encoded = null;
    await expect(uploadPhotos("DS1", "a", [photo()])).rejects.toThrow("PHOTO_UNREADABLE");
    expect(up).not.toHaveBeenCalled();
  });
});

describe("uploads leave no second copies", () => {
  it("after a lost connection the next try goes on from the photos that arrived", async () => {
    const files = [photo(), photo()];
    up.mockResolvedValueOnce({ error: null }).mockResolvedValueOnce({ error: { message: "Failed to fetch" } });
    await expect(uploadPhotos("DS1", "a", files)).rejects.toMatchObject({ message: "Failed to fetch" });
    expect(remove).not.toHaveBeenCalled();
    // the second one had in fact arrived: only its answer was lost
    up.mockResolvedValueOnce({ error: { message: "The resource already exists", statusCode: "409" } });
    const paths = await uploadPhotos("DS1", "a", files);
    expect(up.mock.calls.map((c) => c[0])).toEqual([paths[0], paths[1], paths[1]]);
    expect(await uploadPhotos("DS1", "a", files)).toEqual(paths);
    expect(up).toHaveBeenCalledTimes(3);
    // another unit is another address
    expect((await uploadPhotos("DS1", "b", files))[0]).toMatch(/^DS1\/b\//);
  });
  it("one address belongs to one record: after a discard, or in a changed report, the photo gets a new one", async () => {
    const files = [photo()];
    const [first] = await uploadPhotos("DS1", "a", files);
    await discardPhotos([first]);
    const [second] = await uploadPhotos("DS1", "a", files);
    expect(second).not.toBe(first);
    newAddresses(files);
    expect((await uploadPhotos("DS1", "a", files))[0]).not.toBe(second);
  });
  it("a refused photo removes the others and says it was the photo", async () => {
    up.mockResolvedValueOnce({ error: null }).mockResolvedValueOnce({ error: { message: "new row violates row-level security policy", statusCode: "403" } });
    await expect(uploadPhotos("DS1", "a", [photo(), photo()])).rejects.toThrow("PHOTO_NOT_UPLOADED");
    expect(remove).toHaveBeenCalledWith([up.mock.calls[0][0]]);
  });
});
