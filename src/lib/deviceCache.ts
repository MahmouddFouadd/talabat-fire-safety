/* The last lists the server gave this person, kept on the device for a day, so the app opens and works without internet.
   They are shown only when the server does not answer, with a line that says so and from when they are; they never replace a newer
   answer, and they are removed when the person signs out (also by the idle limit) or somebody else signs in. */
import { useSyncExternalStore } from "react";
import type { Query, QueryClient } from "@tanstack/react-query";
import { del, delMany, get, keys, set } from "idb-keyval";
import { errorCode } from "./errors";
import { cut } from "./supabase";
import type { Staff } from "./types";

export const KEEP_MS = 24 * 3600_000;
/** the lists the field screens need; reports, users and settings of the admin are not kept */
const KEEP = new Set(["my-access", "stores", "store-status", "store-equipment", "store-items", "equipment-types", "settings", "public-settings", "zones", "departments", "asset-types",
  "assets", "asset", "asset-history", "asset-overview", "asset-timeline", "faults", "fault", "my-issues", "fire-branch", "audit-templates", "checklist-audits", "checklist-audit", "maint-due", "my-plan-types", "fire-zones", "my-team", "notifications", "weekly"]);
const SLOW_MS = 3000;
const LIST = "offq:", WHO = "offstaff";
interface Kept { data: unknown; at: number }

/* ── is something old on the screen, and since when ── */
let old: number | null = null; const listeners = new Set<() => void>();
const setOld = (v: number | null) => { if (v === old) return; old = v; listeners.forEach((f) => f()); };
export const useOldData = () => useSyncExternalStore((f) => { listeners.add(f); return () => { listeners.delete(f); }; }, () => old);

/* ── the person ── */
export const keepStaff = (staff: Staff) => set(WHO, { staff, at: Date.now() }).catch(() => undefined);
export async function keptStaff(uid: string): Promise<Staff | null> {
  const x = await get<{ staff: Staff; at: number }>(WHO).catch(() => undefined);
  return x && x.staff.auth_user_id === uid && Date.now() - x.at < KEEP_MS ? x.staff : null;
}
/** Removes the kept lists: everybody's, or everybody's except this person's. */
export async function forgetLists(except?: string) {
  if (!except) { setOld(null); await del(WHO).catch(() => undefined); }
  try { await delMany((await keys()).map(String).filter((k) => k.startsWith(LIST) && !(except && k.startsWith(`${LIST}${except}:`)))); } catch { /* storage blocked */ }
}

const offline = (e: unknown) => errorCode(e) === "NETWORK";
/** Keeps every new answer of the lists above and gives it back when the server cannot be reached. */
export function keepLists(qc: QueryClient, owner: string): () => void {
  const at = (q: Query) => `${LIST}${owner}:${q.queryHash}`; const wanted = (q: Query) => KEEP.has(String(q.queryKey[0]));
  const waiting = new Map<string, Kept>(); const busy = new Set<string>(); const old = new Set<string>(); let timer = 0; let on = true;
  const write = async () => {
    timer = 0; const now = [...waiting]; waiting.clear();
    // no room: the app works as before, only not offline
    for (const [k, v] of now) { if (!on) return; await set(k, v).catch(() => undefined); }
  };
  const show = (q: Query, data: unknown, when: number) => {
    old.add(q.queryHash); setOld(Math.min(when, oldest(qc, old)));
    q.setState({ data, dataUpdatedAt: when, status: "success", error: null });
  };
  const fill = async (q: Query) => {
    if (busy.has(q.queryHash)) return;
    busy.add(q.queryHash);
    try {
      const k = waiting.get(at(q)) ?? await get<Kept>(at(q)).catch(() => undefined);
      if (on && k && Date.now() - k.at < KEEP_MS && q.state.data === undefined) show(q, k.data, k.at);
    } finally { busy.delete(q.queryHash); }
  };
  const look = (q: Query) => {
    if (!wanted(q)) return;
    const s = q.state;
    if (s.data === undefined) {
      if (s.fetchStatus === "paused" || (s.status === "error" && offline(s.error))) void fill(q);
      // a phone connected to a network without internet waits long for an answer
      else if (s.fetchStatus === "fetching") setTimeout(() => { if (q.state.data === undefined && on) void fill(q); }, cut.on ? 0 : SLOW_MS);
    } else if (s.status === "error" && offline(s.error)) show(q, s.data, s.dataUpdatedAt);   // a refresh that failed must not hide what is there
    else if (s.fetchStatus === "paused" && Date.now() - s.dataUpdatedAt > 60_000) { old.add(q.queryHash); setOld(Math.min(s.dataUpdatedAt, oldest(qc, old))); }
  };
  const stop = qc.getQueryCache().subscribe((e) => {
    if (e.type === "added") { look(e.query); return; }
    if (e.type !== "updated") return;
    if (e.action.type === "success" && !e.action.manual) {
      if (wanted(e.query)) { waiting.set(at(e.query), { data: e.query.state.data, at: Date.now() }); timer ||= window.setTimeout(write, 800); }
      old.delete(e.query.queryHash);
      // the server answers again: refresh whatever still shows an old copy
      if (old.size) { const again = new Set(old); old.clear(); void qc.invalidateQueries({ predicate: (q) => again.has(q.queryHash) }); }
      setOld(null);
    } else if (e.action.type === "error" || e.action.type === "fetch" || e.action.type === "pause") look(e.query);
  });
  qc.getQueryCache().getAll().forEach(look);
  // a phone on a network without internet is never told that it is back: ask again now and then
  const again = window.setInterval(() => { if (old.size && navigator.onLine && !cut.on && document.visibilityState === "visible") void qc.invalidateQueries({ predicate: (q) => old.has(q.queryHash) }); }, 30_000);
  void forgetLists(owner);
  void (async () => { for (const k of (await keys()).map(String).filter((x) => x.startsWith(LIST))) { const v = await get<Kept>(k); if (!v || Date.now() - v.at > KEEP_MS) await del(k); } })().catch(() => undefined);
  return () => { on = false; clearTimeout(timer); clearInterval(again); stop(); };
}
const oldest = (qc: QueryClient, hashes: Set<string>) => Math.min(...qc.getQueryCache().getAll().filter((q) => hashes.has(q.queryHash) && q.state.dataUpdatedAt).map((q) => q.state.dataUpdatedAt), Date.now());
