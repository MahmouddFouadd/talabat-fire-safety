import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useInvalidate } from "./api";
import { useAuth } from "./auth";
import { useI18n } from "./i18n";
import { flushOutbox, listOutbox, onOutboxChange, refused, type OutboxItem, type SubmitResult } from "./offline";
import { supabase } from "./supabase";
import { useToast } from "../components/ui";

const RETRY_MS = 60_000;
interface Outbox { items: OutboxItem[]; syncing: boolean; sync: () => Promise<void>; /** answers received since the app was opened, by client_id */ done: Record<string, SubmitResult> }
const Ctx = createContext<Outbox>({ items: [], syncing: false, sync: async () => undefined, done: {} });
export const useOutbox = () => useContext(Ctx);

/** Sends the signed-in person's waiting inspections from any screen. Mounted once, only while somebody is signed in. */
export function OutboxProvider({ children }: { children: ReactNode }) {
  const { staff } = useAuth(); const { t, nf } = useI18n(); const toast = useToast(); const inv = useInvalidate();
  const [items, setItems] = useState<OutboxItem[]>([]); const [syncing, setSyncing] = useState(false); const [done, setDone] = useState<Outbox["done"]>({});
  const owner = staff?.id; const account = staff?.auth_user_id;
  const current = useRef(owner);
  useEffect(() => { current.current = owner; return () => { current.current = undefined; }; }, [owner]);

  const reload = useCallback(async () => {
    if (!owner) return;
    const l = await listOutbox(owner).catch(() => null);
    if (l && current.current === owner) setItems(l);
  }, [owner]);

  const run = useCallback(async (manual: boolean) => {
    if (!owner) return;
    // nothing waiting: no request, no spinner
    if (!(await listOutbox(owner).catch(() => [])).length) return;
    setSyncing(true);
    try {
      const mine = async () => current.current === owner && (await supabase.auth.getSession()).data.session?.user.id === account && current.current === owner;
      const r = await flushOutbox(owner, { mine, manual });
      if (r.sent) {
        setDone((d) => ({ ...d, ...r.results }));
        toast(`${t("submitted")} (${nf(r.sent)})`, "ok");
        void inv("store-status", "inspections", "issues", "dashboard", "latest-per-store");
      }
      if (r.failed && manual) toast(t("syncFailed"), "bad");
    } catch { if (manual) toast(t("syncFailed"), "bad"); }
    finally { setSyncing(false); await reload(); }
  }, [owner, account, reload, t, nf]);
  const latest = useRef(run); latest.current = run;

  useEffect(() => { setItems([]); setDone({}); void reload(); return onOutboxChange(() => void reload()); }, [reload]);
  useEffect(() => {
    if (!owner) return;
    const go = () => { if (navigator.onLine) void latest.current(false); };
    const seen = () => { if (document.visibilityState === "visible") go(); };
    go();
    window.addEventListener("online", go); document.addEventListener("visibilitychange", seen);
    return () => { window.removeEventListener("online", go); document.removeEventListener("visibilitychange", seen); };
  }, [owner]);
  // "online" is not fired when the phone stays connected to a network without internet: try again while something waits
  const waiting = items.some((i) => !refused(i));
  useEffect(() => {
    if (!waiting) return;
    const iv = window.setInterval(() => { if (navigator.onLine) void latest.current(false); }, RETRY_MS);
    return () => window.clearInterval(iv);
  }, [waiting]);

  const value = useMemo(() => ({ items, syncing, sync: () => latest.current(true), done }), [items, syncing, done]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
