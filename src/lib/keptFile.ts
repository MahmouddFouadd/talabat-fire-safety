/* A photo as it is stored on the device: its bytes, not the file. Safari (WebKit) can refuse to store files and blobs in IndexedDB,
   and a kept file may stop being readable later; plain bytes work everywhere. */
export interface KeptFile { bytes: ArrayBuffer; type: string; name: string; at: number }

export async function packFile(f: Blob): Promise<KeptFile> {
  return { bytes: await new Response(f).arrayBuffer(), type: f.type, name: f instanceof File ? f.name : "photo.jpg", at: f instanceof File ? f.lastModified : Date.now() };
}
/** Also takes what older versions stored: the file itself. */
export function unpackFile(k: KeptFile | Blob): Blob {
  return k instanceof Blob ? k : new File([k.bytes], k.name, { type: k.type || "image/jpeg", lastModified: k.at });
}
