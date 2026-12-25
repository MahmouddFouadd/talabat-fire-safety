import { get, set, del, keys } from "idb-keyval";
import { supabase } from "./supabase";
import { errorCode } from "./errors";

/** Inspection payload sent to public.submit_inspection(). Never contains tokens. */
export interface InspectionPayload {
  client_id: string;
  store_code: string;
  p6: { good: number; dmg: number; miss: number; rmk?: string };
  co2: { good: number; dmg: number; miss: number; rmk?: string };
  fs: { good: number; dmg: number; miss: number; rmk?: string };
  hc: { ok: number; hose: string; valve: string; glass: string; rmk?: string };
  /** system is computed from the items (never chosen); *_rmk is required for every item that is not healthy */
  al: { system: string; battery: string; detectors: string; mcp: string; sounders: string; rmk?: string;
        battery_rmk?: string; detectors_rmk?: string; mcp_rmk?: string; sounders_rmk?: string };
  fp: { available: boolean; running: string; tested: string; rmk?: string };
  /** custom equipment added by admins: count → good/dmg/miss, check → ok */
  /** equipment whose defect is not the one already open for it (migration 44); left out = the same defect */
  new_issues?: string[];
  items?: Record<string, { good?: number; dmg?: number; miss?: number; ok?: boolean; rmk?: string }>;
  general_remarks?: string;
  override?: boolean;
  override_reason?: string;
  /** set only when a queued inspection is sent: how long it waited on this device, so it keeps the day it was done */
  offline_seconds?: number;
}
export interface Draft {
  payload: InspectionPayload; step: number; owner: string; updatedAt: number;
  /** sections the person changed or confirmed, and the installed quantities the draft was filled against (missing in drafts of older versions) */
  touched?: string[]; qty?: Record<string, number>;
}
export interface OutboxItem { payload: InspectionPayload; owner: string; queuedAt: number; attempts: number; lastError?: string; storeName: string; }

const DRAFT = (owner: string, store: string) => `draft:${owner}:${store}`;
const OUT = (id: string) => `outbox:${id}`;

export const drafts = {
  get: (owner: string, store: string) => get<Draft>(DRAFT(owner, store)),
  save: (d: Draft) => set(DRAFT(d.owner, d.payload.store_code), { ...d, updatedAt: Date.now() }),
  remove: (owner: string, store: string) => del(DRAFT(owner, store)),
};

export async function listOutbox(owner: string): Promise<OutboxItem[]> {
  const ks = (await keys()).filter((k) => String(k).startsWith("outbox:"));
  const items = await Promise.all(ks.map((k) => get<OutboxItem>(k)));
  return items.filter((i): i is OutboxItem => !!i && i.owner === owner).sort((a, b) => a.queuedAt - b.queuedAt);
}

/** Told whenever the queue changes, so every screen shows the same count. */
const listeners = new Set<() => void>();
export function onOutboxChange(f: () => void) { listeners.add(f); return () => { listeners.delete(f); }; }
const changed = () => listeners.forEach((f) => f());

export async function enqueue(item: OutboxItem) { await set(OUT(item.payload.client_id), item); changed(); }

/** The server read this inspection and refused it. Lost connections, an ended session or a gateway error are not a refusal: sending again is enough. */
export function refused(item: Pick<OutboxItem, "lastError">): boolean {
  if (!item.lastError) return false;
  return !["NETWORK", "NOT_AUTHENTICATED", "SESSION_EXPIRED"].includes(errorCode(new Error(item.lastError)))
    && !/jwt|token|gateway|unavailable|upstream|connection|<html/i.test(item.lastError);
}

/** `issues` is missing when the server answers a repeated request (the inspection was saved the first time) */
export type SubmitResult = { id: string; code: string; overall: "ok" | "warn"; issues?: { equipment: string; priority: string; code?: string; /** written on the issue that was already open */ same?: boolean }[]; replayed: boolean };

/** Submit once. Network failures keep the item queued; business errors are returned so the user can fix them. */
export async function submitPayload(payload: InspectionPayload): Promise<SubmitResult> {
  const { data, error } = await supabase.rpc("submit_inspection", { p: payload });
  if (error) throw error;
  return data as SubmitResult;
}

/** Seconds since the inspection was queued. A length of time, not a date, so a clock that is wrong
    by the same amount all along does not matter; a clock corrected in between shifts it (the server stores both times and logs a past week). */
export const waitedSeconds = (queuedAt: number, now = Date.now()) => Math.max(0, Math.round((now - queuedAt) / 1000));

const WEEK_S = 7 * 86400;
export interface FlushResult { sent: number; failed: number; results: Record<string, SubmitResult> }
export interface FlushOptions {
  /** is this person still the one signed in? checked before every item, so a queue is never sent under another account */
  mine?: () => boolean | Promise<boolean>;
  /** the person pressed "send now": also retry what the server refused */
  manual?: boolean;
}
// One sync at a time: the "online" event, the app start, the timer and the Sync button can fire together.
let running: { owner: string; job: Promise<FlushResult> } | null = null;
export async function flushOutbox(owner: string, opt: FlushOptions = {}): Promise<FlushResult> {
  while (running) { if (running.owner === owner && !opt.manual) return running.job; await running.job.catch(() => undefined); }
  const job = acrossTabs(() => flushOnce(owner, opt)).finally(() => { running = null; changed(); });
  running = { owner, job };
  return job;
}

/** Two open tabs share one queue: only one of them sends at a time. */
async function acrossTabs(run: () => Promise<FlushResult>): Promise<FlushResult> {
  if (!navigator.locks) return run();
  return navigator.locks.request("fs-outbox", { ifAvailable: true }, (lock) => (lock ? run() : { sent: 0, failed: 0, results: {} }));
}

async function flushOnce(owner: string, { mine = () => true, manual }: FlushOptions): Promise<FlushResult> {
  const out: FlushResult = { sent: 0, failed: 0, results: {} };
  if (!navigator.onLine) return out;
  for (const item of await listOutbox(owner)) {
    const id = item.payload.client_id;
    // refused as "already inspected this week": sent again by itself weeks later it could be saved as another week's inspection.
    // By hand only while the server still uses the real day (7 days); after that it can only be deleted.
    if (item.lastError && errorCode(new Error(item.lastError)) === "DUPLICATE_WEEK" && (!manual || waitedSeconds(item.queuedAt) >= WEEK_S - 3600)) { if (manual) out.failed++; continue; }
    if (!(await mine())) break;
    try {
      out.results[id] = await submitPayload({ ...item.payload, offline_seconds: waitedSeconds(item.queuedAt) });          // idempotent by client_id
      await del(OUT(id));
      const d = await drafts.get(owner, item.payload.store_code);
      if (d?.payload.client_id === id) await drafts.remove(owner, item.payload.store_code);
      out.sent++;
    } catch (e) {
      out.failed++;
      // a lost connection says nothing new about an inspection the server already refused
      const msg = refused(item) && !refused({ lastError: (e as Error)?.message }) ? item.lastError : (e as Error)?.message || "error";
      if (await get(OUT(id))) await set(OUT(id), { ...item, attempts: item.attempts + 1, lastError: msg });
    }
  }
  return out;
}

export async function removeOutbox(clientId: string) { await del(OUT(clientId)); changed(); }
