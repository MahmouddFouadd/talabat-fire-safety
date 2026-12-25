/* Maintenance photos: resized on the phone, uploaded to the private Storage bucket "maintenance"
   under <store_code>/<asset_id>/<file>, shown through short-lived signed links. Storage policies
   decide who may upload / view (see migration 20261212000014). */
import { useQuery } from "@tanstack/react-query";
import { supabase } from "./supabase";
import { errorCode } from "./errors";

export const PHOTO_BUCKET = "maintenance";
export const MAX_PHOTOS = 4;
const MAX_SIDE = 1600;
const QUALITY = 0.8;

/** The picture itself, turned the right way up. Some browsers cannot read a file one way but can the other. */
async function decode(file: Blob): Promise<{ img: CanvasImageSource; w: number; h: number; done: () => void }> {
  if (typeof createImageBitmap === "function") {
    try {
      const b = await createImageBitmap(file, { imageOrientation: "from-image" } as ImageBitmapOptions);
      return { img: b, w: b.width, h: b.height, done: () => b.close?.() };
    } catch { /* try the image element */ }
  }
  const url = URL.createObjectURL(file); const done = () => URL.revokeObjectURL(url);
  const img = new Image();
  try {
    await new Promise<void>((ok, no) => { img.onload = () => ok(); img.onerror = () => no(new Error("PHOTO_UNREADABLE")); img.src = url; });
  } catch (e) { done(); throw e; }
  return { img, w: img.naturalWidth, h: img.naturalHeight, done };
}

/** Downscale to at most 1600 px on the long side and re-encode as JPEG. This also drops EXIF / GPS, so a photo that
    cannot be re-encoded is refused (PHOTO_UNREADABLE): the original, with the place it was taken, is never uploaded. */
export async function shrinkImage(file: Blob): Promise<Blob> {
  const { img, w: iw, h: ih, done } = await decode(file);
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(iw, ih));
    const canvas = document.createElement("canvas"); canvas.width = Math.max(1, Math.round(iw * scale)); canvas.height = Math.max(1, Math.round(ih * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx || !iw || !ih) throw new Error("PHOTO_UNREADABLE");
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const out = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", QUALITY));
    if (!out) throw new Error("PHOTO_UNREADABLE");
    return out;
  } finally { done(); }
}

/** random UUID v4 (crypto.randomUUID is missing on plain-http pages and some older WebViews) */
export const newId = (): string => (crypto.randomUUID ? crypto.randomUUID()
  : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (Number(c) ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (Number(c) / 4)))).toString(16)));
const rand = newId;

// each chosen file keeps its address while the form is open: sending again after a lost connection uses the photo that
// already arrived instead of leaving a second copy of it in the storage
// (one address belongs to one record: a discarded photo, or one in a changed report, gets a new address)
const pathOf = new WeakMap<Blob, string>(); const stored = new Set<string>(); const retired = new Set<string>();
const isThere = (e: { message?: string; statusCode?: string }) => String(e.statusCode) === "409" || /already exists/i.test(e.message ?? "");

/** Saves one photo, already small, at an address of its own. Already there = saved by an earlier try whose answer was lost. */
export async function putPhoto(path: string, small: Blob) {
  const { error } = await supabase.storage.from(PHOTO_BUCKET).upload(path, small, { contentType: "image/jpeg", upsert: false });
  if (!error || isThere(error)) return;
  const status = Number((error as { statusCode?: string }).statusCode ?? 0);
  if (errorCode(error) === "NETWORK" || status === 401 || status === 429 || status >= 500 || /jwt|token/i.test(error.message)) throw error;
  throw new Error("PHOTO_NOT_UPLOADED");
}
export async function removePhotos(paths: string[]) {
  if (paths.length) try { await supabase.storage.from(PHOTO_BUCKET).remove(paths); } catch { /* best effort */ }
}

/** Uploads every file and returns the storage paths. Throws when a photo fails (the message says it was the photo);
    the ones already uploaded are removed, except after a lost connection: the next try goes on from them. */
export async function uploadPhotos(storeCode: string, assetId: string, files: Blob[], onProgress?: (done: number, total: number) => void): Promise<string[]> {
  const paths: string[] = []; const prefix = `${storeCode}/${assetId}/`;
  try {
    for (const f of files) {
      let path = pathOf.get(f);
      if (!path?.startsWith(prefix) || retired.has(path)) { path = `${prefix}${rand()}.jpg`; pathOf.set(f, path); }
      if (!stored.has(path)) {
        const blob = await shrinkImage(f);
        const { error } = await supabase.storage.from(PHOTO_BUCKET).upload(path, blob, { contentType: "image/jpeg", upsert: false });
        if (error && !isThere(error)) throw error;
        stored.add(path);
      }
      paths.push(path);
      onProgress?.(paths.length, files.length);
    }
    return paths;
  } catch (e) {
    const code = errorCode(e);
    if (code === "NETWORK") throw e;
    await discardPhotos(paths);
    throw ["PHOTO_UNREADABLE", "SESSION_EXPIRED", "NOT_AUTHENTICATED"].includes(code) ? e : new Error("PHOTO_NOT_UPLOADED");
  }
}

/** The same photos in a changed report: the first one may have been saved with them although its answer was lost. */
export const newAddresses = (files: Blob[]) => files.forEach((f) => pathOf.delete(f));

/** Removes uploads that were never attached to a record (the server only allows that for the uploader). */
export async function discardPhotos(paths: string[]) {
  if (!paths.length) return;
  paths.forEach((p) => { stored.delete(p); retired.add(p); });
  try { await supabase.storage.from(PHOTO_BUCKET).remove(paths); } catch { /* best effort */ }
}

/** Signed links (1 hour) for a set of photo paths. */
export const usePhotoUrls = (paths: string[]) => useQuery({
  enabled: paths.length > 0,
  queryKey: ["photo-urls", ...paths],
  staleTime: 50 * 60_000,
  queryFn: async () => {
    const { data, error } = await supabase.storage.from(PHOTO_BUCKET).createSignedUrls(paths, 3600);
    if (error) throw error;
    const m: Record<string, string> = {};
    (data ?? []).forEach((d) => { if (d.signedUrl && d.path) m[d.path] = d.signedUrl; });
    return m;
  },
});
