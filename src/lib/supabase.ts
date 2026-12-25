import { createClient } from "@supabase/supabase-js";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config";

// Session is kept by supabase-js (refresh-token rotation). Only the auth session lives in
// localStorage; inspection drafts live in IndexedDB and never contain tokens.
// Every request times out after 20 s so a bad connection shows an error instead of spinning forever;
// sending a file (a photo) gets 2 minutes, a slow phone network needs them.
export const timeoutMs = (init?: RequestInit): number =>
  (typeof FormData !== "undefined" && init?.body instanceof FormData) || (typeof Blob !== "undefined" && init?.body instanceof Blob) ? 120_000 : 20_000;
/** on = the app was opened from the copy on this device and the session is not renewed yet. A request now would go out as
    "nobody" and be answered with empty lists, so only the renewal itself may leave; everything else fails like "no internet". */
export const cut = { on: false };
const timedFetch: typeof fetch = (input, init) => {
  if (cut.on && !/\/auth\/v1\//.test(String(input instanceof Request ? input.url : input))) return Promise.reject(new TypeError("Failed to fetch"));
  if (init?.signal || typeof AbortController === "undefined") return fetch(input, init);
  const ctl = new AbortController();
  const id = setTimeout(() => ctl.abort(), timeoutMs(init));
  return fetch(input, { ...init, signal: ctl.signal }).finally(() => clearTimeout(id));
};

/** where supabase-js keeps the session on this device */
export const AUTH_KEY = "fs-auth";

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: AUTH_KEY },
  global: { fetch: timedFetch },
});
