import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useInvalidate } from "./api";
import { useAuth } from "./auth";
import { useI18n } from "./i18n";
import { flushOutbox, listOutbox, onOutboxChange, refused, type OutboxItem, type SubmitResult } from "./offline";
import { flushWork, listWork, onWorkChange, sweepPhotos, type WorkFlush, type WorkItem } from "./work";
import { supabase } from "./supabase";
import { useToast } from "../components/ui";

const RETRY_MS = 60_000;
interface Outbox {
  /** fire inspections */
  items: OutboxItem[];
  /** every other work waiting on this device */
  work: WorkItem[];
  syncing: boolean; sync: () => Promise<void>;
  /** answers received since the app was opened, by client_id */
  done: Record<string, SubmitResult>;
  /** sends work just saved, for the form that saved it (the form tells the person) */
  sendNow: (id: string, onProgress?: (done: number, total: number) => void) => Promise<WorkFlush>;
  peek: (id: string) => Promise<WorkItem | undefined>;
}
const none = { sent: 0, failed: 0, results: {}, errors: {} };
const Ctx = createContext<Outbox>({ items: [], work: [], syncing: false, sync: async () => undefined, done: {}, sendNow: async () => none, peek: async () => undefined });
export const useOutbox = () => useContext(Ctx);

const INSPECTION_LISTS = ["store-status", "inspections", "issues", "dashboard", "latest-per-store", "fire-branch"];
const WORK_LISTS = ["faults", "fault", "asset-history", "asset-overview", "asset-timeline", "equipment-search", "notifications", "maint-dashboard", "maint-due", "weekly",
  "checklist-audits", "checklist-audit", "my-issues", "issues", "fire-branch", "store-status"];

/** Sends the signed-in person's waiting work from any screen. Mounted once, only while somebody is signed in. */
export function OutboxProvider({ children }: { children: ReactNode }) {
  const { staff } = useAuth(); const { t, nf } = useI18n(); const toast = useToast(); const inv = useInvalidate();
  const [items, setItems] = useState<OutboxItem[]>([]); const [work, setWork] = useState<WorkItem[]>([]);
  const [syncing, setSyncing] = useState(false); const [done, setDone] = useState<Outbox["done"]>({});
  const owner = staff?.id; const account = staff?.auth_user_id;
  const current = useRef(owner);
  useEffect(() => { current.current = owner; return () => { current.current = undefined; }; }, [owner]);

  const reload = useCallback(async () => {
    if (!owner) return;
    const [l, w] = await Promise.all([listOutbox(owner).catch(() => null), listWork(owner).catch(() => null)]);
    if (current.current !== owner) return;
    if (l) setItems(l);
    if (w) setWork(w);
  }, [owner]);
  const mine = useCallback(async () => current.current === owner && (await supabase.auth.getSession()).data.session?.user.id === account && current.current === owner, [owner, account]);

  const run = useCallback(async (manual: boolean) => {
    if (!owner) return;
    // nothing waiting: no request, no spinner
    const [l, w] = await Promise.all([listOutbox(owner).catch(() => []), listWork(owner).catch(() => [])]);
    if (!l.length && !w.length) return;
    setSyncing(true);
    try {
      const r = l.length ? await flushOutbox(owner, { mine, manual }) : { sent: 0, failed: 0, results: {} };
      const k = w.length ? await flushWork(owner, { mine, manual }) : none;
      if (r.sent) { setDone((d) => ({ ...d, ...r.results })); void inv(...INSPECTION_LISTS); }
      if (k.sent) void inv(...WORK_LISTS);
      if (k.sent) toast(`${t("wk_sent")} (${nf(r.sent + k.sent)})`, "ok"); else if (r.sent) toast(`${t("submitted")} (${nf(r.sent)})`, "ok");
      if (r.failed + k.failed && manual) toast(t("syncFailed"), "bad");
    } catch { if (manual) toast(t("syncFailed"), "bad"); }
    finally { setSyncing(false); await reload(); }
  }, [owner, mine, reload, t, nf]);
  const latest = useRef(run); latest.current = run;

  const sendNow = useCallback<Outbox["sendNow"]>(async (id, onProgress) => {
    if (!owner) return none;
    const r = await flushWork(owner, { mine, only: id, onProgress });
    if (r.sent) void inv(...WORK_LISTS);
    return r;
  }, [owner, mine]);
  const peek = useCallback(async (id: string) => (owner ? (await listWork(owner)).find((i) => i.id === id) : undefined), [owner]);

  useEffect(() => {
    setItems([]); setWork([]); setDone({}); void reload();
    const a = onOutboxChange(() => void reload()); const b = onWorkChange(() => void reload());
    return () => { a(); b(); };
  }, [reload]);
  useEffect(() => { void sweepPhotos().catch(() => undefined); }, []);
  useEffect(() => {
    if (!owner) return;
    const go = () => { if (navigator.onLine) void latest.current(false); };
    const seen = () => { if (document.visibilityState === "visible") { void reload(); go(); } };   // another tab may have changed the list
    go();
    window.addEventListener("online", go); document.addEventListener("visibilitychange", seen);
    return () => { window.removeEventListener("online", go); document.removeEventListener("visibilitychange", seen); };
  }, [owner, reload]);
  // "online" is not fired when the phone stays connected to a network without internet: try again while something waits
  const waiting = items.some((i) => !refused(i)) || work.some((i) => !i.refused);
  useEffect(() => {
    if (!waiting) return;
    const iv = window.setInterval(() => { if (navigator.onLine) void latest.current(false); }, RETRY_MS);
    return () => window.clearInterval(iv);
  }, [waiting]);

  const value = useMemo(() => ({ items, work, syncing, sync: () => latest.current(true), done, sendNow, peek }), [items, work, syncing, done, sendNow, peek]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
