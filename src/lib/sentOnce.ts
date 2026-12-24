import { useRef } from "react";
import { newAddresses, newId } from "./photos";

/** What a form says, without the id: photos by name, size and date, so the same ones match after the app was closed. */
export const printOf = (fields: unknown, files: File[] = []) => JSON.stringify([fields, files.map((f) => [f.name, f.size, f.lastModified])]);

/** The server answers a repeated id with "already saved" and keeps the FIRST version. Did the person change the form after a send
    whose answer was lost? Then the change was not saved, and saying "saved" would be wrong. */
export const firstVersionKept = (replayed: boolean | undefined, sent: string | null, now: string) => !!replayed && sent !== now;
/** The same answers again hours later are a new check of the unit, not a retry: "already saved" must not swallow it either. */
export const RETRY_MS = 6 * 3600_000;

/** One record per form. `before()` is called with what is about to be sent, `lost()` when no answer came,
    `refused()` when the server said no; `kept(replayed)` tells whether only an earlier version was saved, and starts a new record. */
export function useSentOnce() {
  // `before` belongs right before the request: an upload that failed sent nothing
  const id = useRef(newId()); const sent = useRef<string | null>(null); const now = useRef("");
  const fresh = () => { id.current = newId(); sent.current = null; };
  return {
    id: () => id.current,
    before: (print: string) => { now.current = print; sent.current ??= print; },
    refused: fresh,
    kept: (replayed: boolean | undefined, files: File[]) => {
      if (!firstVersionKept(replayed, sent.current, now.current)) return false;
      fresh(); newAddresses(files); return true;       // the first record owns the photos it was saved with
    },
  };
}
