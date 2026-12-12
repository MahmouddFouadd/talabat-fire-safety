/* Maintenance photos: resized on the phone, uploaded to the private Storage bucket "maintenance"
   under <store_code>/<asset_id>/<file>, shown through short-lived signed links. Storage policies
   decide who may upload / view (see migration 20261212000014). */
import { useQuery } from "@tanstack/react-query";
import { supabase } from "./supabase";

export const PHOTO_BUCKET = "maintenance";
export const MAX_PHOTOS = 4;
const MAX_SIDE = 1600;
const QUALITY = 0.8;

/** Downscale to at most 1600 px on the long side and re-encode as JPEG (also drops EXIF/GPS). */
export async function shrinkImage(file: Blob): Promise<Blob> {
  if (typeof createImageBitmap !== "function") return file;
  let bmp: ImageBitmap;
  try { bmp = await createImageBitmap(file, { imageOrientation: "from-image" } as ImageBitmapOptions); } catch { return file; }
  const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * scale)); const h = Math.max(1, Math.round(bmp.height * scale));
  const canvas = document.createElement("canvas"); canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) { bmp.close?.(); return file; }
  ctx.drawImage(bmp, 0, 0, w, h); bmp.close?.();
  const out = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", QUALITY));
  return out ?? file;
}

/** random UUID v4 (crypto.randomUUID is missing on plain-http pages and some older WebViews) */
export const newId = (): string => (crypto.randomUUID ? crypto.randomUUID()
  : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (Number(c) ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (Number(c) / 4)))).toString(16)));
const rand = newId;

/** Uploads every file; on any failure removes the ones already uploaded and throws. Returns storage paths. */
export async function uploadPhotos(storeCode: string, assetId: string, files: Blob[], onProgress?: (done: number, total: number) => void): Promise<string[]> {
  const paths: string[] = [];
  try {
    for (const f of files) {
      const blob = await shrinkImage(f);
      const path = `${storeCode}/${assetId}/${rand()}.jpg`;
      const { error } = await supabase.storage.from(PHOTO_BUCKET).upload(path, blob, { contentType: "image/jpeg", upsert: false });
      if (error) throw error;
      paths.push(path);
      onProgress?.(paths.length, files.length);
    }
    return paths;
  } catch (e) {
    await discardPhotos(paths);
    throw e;
  }
}

/** Removes uploads that were never attached to a record (the server only allows that for the uploader). */
export async function discardPhotos(paths: string[]) {
  if (!paths.length) return;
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
