import { useEffect, useRef, useState } from "react";
import { useErrorToast, useToast } from "../components/ui";
import { useAuth } from "./auth";
import { errorCode } from "./errors";
import { useI18n } from "./i18n";
import { useOutbox } from "./outbox";
import { draftKey, enqueueWork, inTime, onReopened, reopenWork, sendUnkept, takeWanted, workDrafts, type NewWork, type WorkItem, type WorkKind, type WorkResult } from "./work";

type Files = Record<string, File[]>;
export type Saved = { sent: WorkResult } | { waiting: true };

/** A field form that is never lost: every change is kept on the device, "save" stores the work first and then sends it.
    `ref` says which form it is (the unit, the fault …); undefined while that is not known yet. */
export function useWorkForm<F extends object, S extends string = never>(kind: WorkKind, ref: string | undefined, blank: F, slots: readonly S[] = []) {
  const { staff } = useAuth(); const { t, nf } = useI18n(); const toast = useToast(); const err = useErrorToast(); const outbox = useOutbox();
  const key = staff && ref !== undefined ? draftKey(staff.id, kind, ref) : null;
  const empty = () => Object.fromEntries(slots.map((s) => [s, []])) as unknown as Record<S, File[]>;
  const [f, setF] = useState(blank); const [files, setFiles] = useState(empty);
  const [readyFor, setReadyFor] = useState<string | null>(null); const [restoredAt, setRestoredAt] = useState<number | null>(null);
  const [dirty, setDirty] = useState(false); const [busy, setBusy] = useState<string | null>(null);
  const first = useRef(blank); first.current = blank; const start = useRef(blank); const shown = useRef(true); const told = useRef(false); const sending = useRef(false);
  /** only when the device cannot store anything: the same content sent again keeps its id */
  const unkept = useRef({ id: "", print: "" });

  const [again, setAgain] = useState(0);
  useEffect(() => onReopened((k) => { if (k === key && !sending.current) setAgain((n) => n + 1); }), [key]);
  useEffect(() => {
    if (!key) return;
    let on = true; start.current = first.current;
    takeWanted(key).catch(() => undefined).then(() => workDrafts.load<F>(key)).catch(() => null).then((d) => {
      if (!on) return;
      setF({ ...start.current, ...d?.fields }); setFiles({ ...empty(), ...d?.files }); setRestoredAt(d?.at ?? null); setDirty(false); setReadyFor(key);
    });
    return () => { on = false; };
  }, [key, again]);

  // kept shortly after a change, and at once when the screen or the app is left (the camera may push the app out of memory)
  const live = useRef({ dirty, keep: () => {} });
  useEffect(() => {
    live.current = { dirty: dirty && readyFor === key, keep: () => {
      if (key && staff && !sending.current) workDrafts.save(key, staff.id, f, files as Files).catch((e) => { if (!told.current && shown.current) { told.current = true; err(e); } });
    } };
  });
  useEffect(() => { if (live.current.dirty) { const id = setTimeout(() => live.current.keep(), 400); return () => clearTimeout(id); } }, [dirty, f]);
  useEffect(() => { if (live.current.dirty) live.current.keep(); }, [files]);       // a photo cannot be typed again: at once
  useEffect(() => {
    shown.current = true;
    const flush = () => { if (live.current.dirty) live.current.keep(); };
    const hidden = () => { if (document.visibilityState === "hidden") flush(); };
    document.addEventListener("visibilitychange", hidden);
    return () => { document.removeEventListener("visibilitychange", hidden); shown.current = false; flush(); };
  }, []);

  async function discard() {
    live.current.dirty = false; setDirty(false); setRestoredAt(null); setF(start.current); setFiles(empty());
    if (key) await workDrafts.remove(key).catch(() => undefined);
  }

  /** null = not saved: the form stays as it is and the reason was shown */
  async function save(w: Pick<NewWork, "open" | "group" | "place" | "body">): Promise<Saved | null> {
    if (!key || !staff || sending.current) return null;
    sending.current = true; setBusy(t("sending"));
    const progress = (d: number, n: number) => { if (shown.current) setBusy(`${t("uploading")} ${nf(d)}/${nf(n)}`); };
    const back = (e: unknown) => { sending.current = false; setDirty(true); err(e); return null; };
    try {
      const print = JSON.stringify([w.body, Object.values(files as Files).map((l) => l.map((x) => [x.name, x.size]))]);
      const { item, kept } = await enqueueWork({ ...w, owner: staff.id, kind, draft: key, fields: f, id: unkept.current.print === print ? unkept.current.id : undefined }, files as Files);
      if (!kept) {
        unkept.current = { id: item.id, print };
        try { const sent = await sendUnkept(item, progress); await workDrafts.remove(key).catch(() => undefined); return { sent }; }
        catch (e) { return back(errorCode(e) === "NETWORK" ? new Error("STORAGE_FULL") : e); }
      }
      const r = navigator.onLine ? await inTime(outbox.sendNow(item.id, progress)) : null;
      if (r?.results[item.id]) return { sent: r.results[item.id] };
      const e = r?.errors[item.id]; const left = e ? await refusedItem(outbox.peek, item.id) : null;
      // the server said no while the person is still here: back to the form, not to the list
      if (left && shown.current && await reopenWork(left)) return back(e);
      return { waiting: true };
    } catch (e) { return back(e); }
    finally { if (shown.current) setBusy(null); }
  }
  const saved = (r: Saved, text?: string) => toast("sent" in r ? text ?? t("saved") : t("wk_kept"), "ok");

  return {
    ready: !!key && readyFor === key, f, files, restoredAt, busy, discard, save, saved,
    set: (p: Partial<F>) => { setF((x) => ({ ...x, ...p })); setDirty(true); },
    setFiles: (slot: S, list: File[]) => { setFiles((x) => ({ ...x, [slot]: list })); setDirty(true); },
  };
}
async function refusedItem(peek: (id: string) => Promise<WorkItem | undefined>, id: string) { const i = await peek(id); return i?.refused ? i : null; }
