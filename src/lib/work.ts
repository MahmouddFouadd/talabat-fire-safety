/* Work done in the field, kept on this device until the server has it (IndexedDB, survives closing or killing the app):
     • drafts  – a form being filled, with its photos
     • queue   – a form that was saved, waiting to be sent: fault report, repair, weekly check, periodic maintenance, checklist,
                 note / status of a fault, a fire problem, work on a fire issue
   Photos have records of their own, already made small, so they are written once and not with every letter typed.
   A saved form never changes after that: the same id with the same content may be sent as often as needed, the server saves it once
   (submit_work, migration 43). Fire inspections have their own, older queue in offline.ts. */
import { createStore, del, delMany, get, getMany, keys, promisifyRequest, set } from "idb-keyval";
import { auditDrafts, type AuditForm, type LocalDraft } from "./auditDrafts";
import { errorCode } from "./errors";
import { packFile, unpackFile, type KeptFile } from "./keptFile";
import { currentStore } from "./maint";
import { refused as notJustConnection, waitedSeconds } from "./offline";
import { newId, putPhoto, removePhotos, shrinkImage } from "./photos";
import { supabase } from "./supabase";

export type WorkKind = "fault" | "repair" | "audit" | "periodic" | "checklist" | "faultnote" | "issue" | "fire";
/** a photo on this device; at = its address in the storage, chosen before the first upload so a retry never leaves a second copy */
export interface PhotoRef { id: string; name: string; at?: string; up?: boolean }
type Photos = Record<string, PhotoRef[]>;
export interface WorkPlace { label: string; asset?: string; store?: string; storeName?: string }
export interface WorkDraft<F = Record<string, unknown>> { owner: string; at: number; fields: F; photos: Photos }
export interface WorkItem {
  id: string; owner: string; kind: WorkKind;
  /** the draft it came from, and the screen that shows it: to open it again */
  draft: string; open: string;
  /** items of one group (a fault, an issue) are sent in the order they were saved; the later ones wait for the earlier. Its own id = waits for nothing */
  group: string;
  place: WorkPlace; fields: Record<string, unknown>;
  /** what the server function takes; the photo addresses are added when it is sent */
  body: Record<string, unknown>; photos: Photos;
  queuedAt: number;
  /** requests that left for the server: after the first one it may be saved already */
  attempts: number; lastError?: string;
  /** the server read it and said no: it waits for the person */
  refused?: boolean;
}
export interface WorkResult { id: string; code?: string; fault_code?: string | null; status?: string; replayed: boolean }

const DRAFT = "workdraft:", ITEM = "work:", PHOTO = "workphoto:";
export const draftKey = (owner: string, kind: WorkKind, ref: string) => `${DRAFT}${owner}:${kind}:${ref}`;
const db = createStore("keyval-store", "keyval");     // the same place get / set use
/** all or nothing: work is never in two places, nor in none */
const move = (put: [string, unknown][], drop: string[]) => db("readwrite", (s) => { put.forEach(([k, v]) => s.put(v, k)); drop.forEach((k) => s.delete(k)); return promisifyRequest(s.transaction); });
/** Changes a waiting item only if it is still there: it may have been opened or deleted meanwhile, also in another tab. null = it is gone. */
const claim = <T,>(key: string, f: (cur: WorkItem, s: IDBObjectStore) => T): Promise<T | null> => db("readwrite", async (s) => {
  const cur = await promisifyRequest<WorkItem | undefined>(s.get(key));
  return cur ? f(cur, s) : null;
});
const keysOf = async (prefix: string) => (await keys()).map(String).filter((k) => k.startsWith(prefix));
const refsOf = (p: Photos | undefined) => Object.values(p ?? {}).flat();

const listeners = new Set<() => void>();
export function onWorkChange(f: () => void) { listeners.add(f); return () => { listeners.delete(f); }; }
const changed = () => listeners.forEach((f) => f());
/** a form that is open right now must show the draft that was put back under it */
const backListeners = new Set<(draft: string) => void>();
export function onReopened(f: (draft: string) => void) { backListeners.add(f); return () => { backListeners.delete(f); }; }

/** how long the person waits for the server before the form closes; sending goes on by itself */
const WAIT_MS = 15_000;
export const inTime = <T,>(p: Promise<T>) => Promise.race([p, new Promise<null>((ok) => setTimeout(() => ok(null), WAIT_MS))]);

// one operation on the drafts at a time: a late autosave must never bring back a draft that was just sent or thrown away
let last: Promise<unknown> = Promise.resolve();
function inTurn<T>(f: () => Promise<T>): Promise<T> { const p = last.then(f); last = p.catch(() => undefined); return p; }

/* ── photos ── */
const refOf = new WeakMap<File, PhotoRef>();
/** photos this device has no room for: they are sent if the app stays open */
const memory = new Map<string, Blob>();
/** records removed since: a photo still open in a form is written again under a new one */
const gone = new Set<string>();
interface StoredPhoto { file: KeptFile; small: boolean; at: number }
/** Keeps a chosen photo. `full` = there was no room for it on the device. */
async function keepPhoto(f: File): Promise<{ ref: PhotoRef; full: boolean }> {
  const had = refOf.get(f); const known = had && !gone.has(had.id) ? had : undefined;
  if (known && !memory.has(known.id)) return { ref: known, full: false };
  const ref = known ?? { id: `${PHOTO}${Date.now()}-${newId()}`, name: f.name };
  // a photo that cannot be opened is kept as it is; sending says so
  const small = await shrinkImage(f).catch(() => null);
  refOf.set(f, ref);
  try { await set(ref.id, { file: await packFile(small ?? f), small: !!small, at: Date.now() } satisfies StoredPhoto); memory.delete(ref.id); return { ref, full: false }; }
  catch { memory.set(ref.id, f); return { ref, full: true }; }
}
async function keepPhotos(files: Record<string, File[]>): Promise<{ photos: Photos; full: boolean }> {
  const photos: Photos = {}; let full = false;
  for (const [slot, list] of Object.entries(files)) { photos[slot] = []; for (const f of list) { const k = await keepPhoto(f); full ||= k.full; photos[slot].push(k.ref); } }
  return { photos, full };
}
async function filesOf(photos: Photos): Promise<Record<string, File[]>> {
  const out: Record<string, File[]> = {};
  for (const [slot, refs] of Object.entries(photos)) {
    // one photo that cannot be read must not hide the rest of the work
    const found = await Promise.all(refs.map((r) => get<StoredPhoto>(r.id).catch(() => undefined)));
    out[slot] = found.flatMap((x, i) => { if (!x) return []; const f = new File([x.file.bytes], refs[i].name, { type: x.file.type || "image/jpeg", lastModified: x.at }); refOf.set(f, refs[i]); return [f]; });
  }
  return out;
}
async function photoToSend(ref: PhotoRef): Promise<Blob> {
  const s = await get<StoredPhoto>(ref.id).catch(() => undefined);
  const kept = s && unpackFile(s.file);
  if (s?.small) return kept!;
  const raw = kept ?? memory.get(ref.id);
  if (!raw) throw new Error("PHOTO_LOST");
  return shrinkImage(raw);
}
/** every photo a draft or waiting work points to */
async function usedPhotos() {
  const all = await getMany<{ photos?: Photos } | undefined>([...await keysOf(DRAFT), ...await keysOf(ITEM)]);
  return new Set(all.flatMap((o) => refsOf(o?.photos).map((r) => r.id)));
}
/** Call after the record that held them is written or removed: a photo another one still needs (the same form in two tabs) stays. */
async function dropPhotos(refs: PhotoRef[]) {
  if (!refs.length) return;
  const used = await usedPhotos(); const free = refs.filter((r) => !used.has(r.id));
  free.forEach((r) => { memory.delete(r.id); gone.add(r.id); }); await delMany(free.map((r) => r.id));
}

/* ── drafts ── */
export const workDrafts = {
  load: <F>(key: string) => inTurn(async () => {
    const d = await get<WorkDraft<F>>(key);
    return d ? { fields: d.fields, files: await filesOf(d.photos), at: d.at } : null;
  }),
  /** Throws STORAGE_FULL when something could not be kept. */
  save: (key: string, owner: string, fields: unknown, files: Record<string, File[]>) => inTurn(async () => {
    const before = await get<WorkDraft>(key);
    const { photos, full } = await keepPhotos(files);
    await set(key, { owner, at: Date.now(), fields, photos } as WorkDraft).catch(() => { throw new Error("STORAGE_FULL"); });
    const now = new Set(refsOf(photos).map((r) => r.id));
    await dropPhotos(refsOf(before?.photos).filter((r) => !now.has(r.id)));
    if (full) throw new Error("STORAGE_FULL");
  }),
  remove: (key: string) => inTurn(async () => { const d = await get<WorkDraft>(key); await del(key); await dropPhotos(refsOf(d?.photos)); }),
};

/* ── the queue ── */
export async function listWork(owner: string): Promise<WorkItem[]> {
  const items = await getMany<WorkItem | undefined>(await keysOf(ITEM));
  return items.filter((i): i is WorkItem => !!i && i.owner === owner).sort((a, b) => a.queuedAt - b.queuedAt);
}
export type NewWork = Pick<WorkItem, "owner" | "kind" | "draft" | "open" | "place" | "body"> & { fields: unknown; id?: string; group?: string };
/** Puts a finished form in the queue and removes its draft, in one step. `kept` = false: this device could not store it (send it now or not at all). */
export const enqueueWork = (w: NewWork, files: Record<string, File[]>): Promise<{ item: WorkItem; kept: boolean }> => inTurn(async () => {
  const before = await get<WorkDraft>(w.draft).catch(() => undefined);
  const own = w.kind === "checklist" ? await auditDrafts.photoKeys(w.draft).catch(() => []) : [];   // its drafts keep photos of their own
  const { photos, full } = await keepPhotos(files);
  const id = w.id ?? newId();
  const item: WorkItem = { ...w, fields: w.fields as Record<string, unknown>, id, group: w.group ?? id, photos, queuedAt: Date.now(), attempts: 0 };
  if (full) return { item, kept: false };
  try { await move([[ITEM + item.id, item]], [w.draft, ...own]); } catch { return { item, kept: false }; }
  const now = new Set(refsOf(photos).map((r) => r.id));
  await dropPhotos(refsOf(before?.photos).filter((r) => !now.has(r.id))).catch(() => undefined);
  void navigator.storage?.persist?.().catch(() => undefined);    // ask the browser not to clear it when space runs low
  changed();
  return { item, kept: true };
});
export async function removeWork(item: WorkItem) { await del(ITEM + item.id); await dropPhotos(refsOf(item.photos)); changed(); }
/** Work not sent yet, or refused, can be opened again and corrected. Once a request had no answer it may be saved already: only sending it again is safe. */
export const canReopen = (i: WorkItem) => !!i.refused || i.attempts === 0;
/** A day of tries without a clear answer: the person may give up on it (told that it may be saved already). */
export const isStuck = (i: WorkItem, now = Date.now()) => !i.refused && i.attempts >= 5 && now - i.queuedAt > 86400_000;

/** Work the person asked to open. The form takes it when it really shows: until then it stays in the list, because the screen may be
    closed to them by now (the fault moved, the audit was locked) and a draft nobody can reach would be lost work. */
const wanted = new Map<string, string>();
/** False: its form already has an unfinished draft, which must not be lost. */
export async function askReopen(item: WorkItem): Promise<boolean> {
  if (await get(item.draft)) return false;
  wanted.set(item.draft, item.id); backListeners.forEach((f) => f(item.draft));
  return true;
}
/** For the form, before it loads its draft. */
export async function takeWanted(draft: string) {
  const id = wanted.get(draft); if (!id) return;
  wanted.delete(draft);
  const item = await get<WorkItem>(ITEM + id); if (item) await reopenWork(item);
}
/** Turns waiting work back into its form's draft. False: it was sent, is being sent, or the form has a newer draft. */
export const reopenWork = (item: WorkItem): Promise<boolean> => inTurn(async () => {
  const key = ITEM + item.id; const it = await get<WorkItem>(key);
  if (!it || !canReopen(it) || await get(it.draft)) return false;
  // refused photos were removed from the storage: they get new addresses
  const photos: Photos = Object.fromEntries(Object.entries(it.photos).map(([k, l]) => [k, l.map(({ id, name }) => ({ id, name }))]));
  if (it.kind === "checklist") {
    const files = await filesOf(photos); const { form, client_id, base } = it.fields as unknown as Pick<LocalDraft, "form" | "client_id" | "base">;
    const st: AuditForm["st"] = Object.fromEntries(Object.entries(form.st).map(([k, x]) => [k, { ...x, files: files[`q:${k}`] ?? [] }]));
    await auditDrafts.save(it.draft, { form: { ...form, st }, client_id, base });
    if (!(await claim(key, (cur, s) => { if (!canReopen(cur)) return false; s.delete(key); return true; }))) { await auditDrafts.remove(it.draft); return false; }
    await dropPhotos(refsOf(photos));
  } else {
    const d: WorkDraft = { owner: it.owner, at: it.queuedAt, fields: it.fields, photos };
    if (!(await claim(key, (cur, s) => { if (!canReopen(cur)) return false; s.put(d, it.draft); s.delete(key); return true; }))) return false;
  }
  changed();
  return true;
});

/** Photos no draft and no waiting work points to (the app was closed between two steps). */
export const sweepPhotos = () => inTurn(async () => {
  const all = await keysOf(PHOTO); if (!all.length) return;
  const used = await usedPhotos();
  await delMany(all.filter((k) => !used.has(k) && Date.now() - Number(k.slice(PHOTO.length).split("-")[0]) > 3600_000));
});

/* ── sending ── */
/** Did the server say no (sending again changes nothing), or was it only the connection, the session or a busy server? */
export function isRefusal(e: unknown): boolean {
  const x = e as { message?: string; code?: string; status?: number; statusCode?: string | number } | null;
  if (["NETWORK", "NOT_AUTHENTICATED", "SESSION_EXPIRED"].includes(errorCode(e))) return false;
  const status = Number(x?.statusCode ?? x?.status ?? 0);
  if (status === 401 || status === 408 || status === 429 || status >= 500) return false;
  // Postgres: connection, lock, resources, stopped by the operator, internal
  if (/^(08|40|53|55|57|58|XX)...$/.test(x?.code ?? "") || /^PGRST(0|3)/.test(x?.code ?? "")) return false;
  return notJustConnection({ lastError: x?.message || "error" });
}
/** the functions used before migration 43: every rule is the same, only the time is that of the arrival */
async function sendOld(i: WorkItem, body: Record<string, unknown>) {
  const p = { client_id: i.id, ...body };
  switch (i.kind) {
    case "fault": return supabase.rpc("report_fault", { p });
    case "repair": return supabase.rpc("add_repair", { p });
    case "audit": return supabase.rpc("submit_asset_audit", { p });
    case "periodic": return supabase.rpc("add_periodic_maintenance", { p });
    case "checklist": return supabase.rpc("save_checklist_audit", { p: { ...p, submit: true } });
    case "faultnote": return supabase.rpc("update_fault", { p_fault: body.fault_id, p_status: body.status, p_note: body.note });
    case "fire": return supabase.rpc("report_fire_issue", { p });
    case "issue": return supabase.rpc("work_on_issue", { p_issue: body.issue_id, p_status: body.status, p_note: body.note });
  }
}
type Progress = (done: number, total: number) => void;
interface Sending { keep: () => Promise<void>; /** right before the request that saves it */ asking?: () => Promise<void>; mine?: () => boolean | Promise<boolean>; onProgress?: Progress }
async function send(i: WorkItem, { keep, asking, mine = () => true, onProgress }: Sending): Promise<WorkResult> {
  // photos can take minutes: whoever is signed in by then may be somebody else
  const still = async () => { if (!(await mine())) throw new Error("NOT_AUTHENTICATED"); };
  const refs = refsOf(i.photos); const at: Record<string, string[]> = {};
  if (refs.length) {
    // the unit may have moved to another branch since: its photos are saved under the branch it is in now
    const unit = i.place.asset; const store = unit ? await currentStore(unit).catch((e) => { if (isRefusal(e) && i.place.store) return i.place.store; throw e; }) : i.place.store;
    const prefix = `${store}/${unit ?? "fire"}/`; let done = 0;
    for (const r of refs) {
      if (!r.at?.startsWith(prefix)) { r.at = `${prefix}${newId()}.jpg`; r.up = false; await keep(); }
      if (!r.up) { await still(); await putPhoto(r.at, await photoToSend(r)); r.up = true; await keep(); }
      onProgress?.(++done, refs.length);
    }
    for (const [slot, l] of Object.entries(i.photos)) at[slot] = l.map((r) => r.at!);
  }
  let body: Record<string, unknown> = { ...i.body };
  if (i.kind === "checklist") body.answers = (i.body.answers as { item_id: string; photos: string[] }[]).map((a) => ({ ...a, photos: [...a.photos, ...(at[`q:${a.item_id}`] ?? [])] }));
  else body = { ...body, ...at };
  await still(); await asking?.();
  let { data, error } = await supabase.rpc("submit_work", { p: { client_id: i.id, staff_id: i.owner, kind: i.kind, offline_seconds: waitedSeconds(i.queuedAt), body } });
  if (error && ["PGRST202", "42883"].includes(error.code)) { await still(); ({ data, error } = await sendOld(i, body)); }
  if (error) throw error;
  return { replayed: false, ...(data as object) } as WorkResult;
}
/** Sends work this device could not store: no answer means it is still only in the open form. */
export async function sendUnkept(i: WorkItem, onProgress?: Progress): Promise<WorkResult> {
  try { const r = await send(i, { keep: async () => undefined, onProgress }); await dropPhotos(refsOf(i.photos)).catch(() => undefined); return r; }
  catch (e) { if (isRefusal(e)) await takeBack(i); throw e; }
}
async function takeBack(i: WorkItem) {
  await removePhotos(refsOf(i.photos).filter((r) => r.at && r.up).map((r) => r.at!));
  refsOf(i.photos).forEach((r) => { delete r.at; delete r.up; });
}

export interface WorkFlush { sent: number; failed: number; results: Record<string, WorkResult>; errors: Record<string, unknown> }
export interface WorkFlushOptions {
  /** is this person still the one signed in? asked before every item */
  mine?: () => boolean | Promise<boolean>;
  /** the person pressed "send now": also try again what the server refused */
  manual?: boolean;
  /** only this item, and what must go before it */
  only?: string;
  onProgress?: Progress;
}
let queue: Promise<unknown> = Promise.resolve(); let background: { owner: string; job: Promise<WorkFlush> } | null = null;
export function flushWork(owner: string, opt: WorkFlushOptions = {}): Promise<WorkFlush> {
  const quiet = !opt.only && !opt.manual;
  if (quiet && background?.owner === owner) return background.job;     // the timer, "online" and the app coming back fire together
  const job = queue.then(() => acrossTabs(!quiet, () => flushOnce(owner, opt))).finally(() => { if (background?.job === job) background = null; changed(); });
  queue = job.catch(() => undefined);
  if (quiet) background = { owner, job };
  return job;
}
const GONE = "WORK_GONE";
const nothing = (): WorkFlush => ({ sent: 0, failed: 0, results: {}, errors: {} });
/** Two open tabs share one queue: only one of them sends at a time. */
async function acrossTabs(wait: boolean, run: () => Promise<WorkFlush>): Promise<WorkFlush> {
  if (!navigator.locks) return run();
  return navigator.locks.request("fs-work", wait ? {} : { ifAvailable: true }, (lock) => (lock ? run() : nothing()));
}
async function flushOnce(owner: string, { mine = () => true, manual, only, onProgress }: WorkFlushOptions): Promise<WorkFlush> {
  const out = nothing(); const held = new Set<string>(); let silent = 0;
  const items = await listWork(owner); const group = only && items.find((i) => i.id === only)?.group;
  for (const listed of items) {
    if (only && listed.group !== group) continue;
    if (held.has(listed.group)) continue;
    if (listed.refused && !manual) { held.add(listed.group); continue; }
    if (!(await mine())) break;
    const key = ITEM + listed.id; const i = await get<WorkItem>(key).catch(() => undefined);
    if (!i) continue;                                   // opened or deleted meanwhile
    const before = { refused: i.refused, lastError: i.lastError }; let asked = false;
    const keep = async () => { if (await claim(key, (_, s) => { s.put(i, key); return true; }) === null) throw new Error(GONE); };
    // written down before the request leaves: if the app is killed or the answer is lost, the work may be on the server already
    const asking = async () => { i.attempts += 1; i.refused = false; await keep(); asked = true; };
    try {
      out.results[i.id] = await send(i, { keep, asking, mine, onProgress: i.id === only ? onProgress : undefined });
      await del(key); await dropPhotos(refsOf(i.photos)).catch(() => undefined);
      out.sent++;
    } catch (e) {
      if ((e as Error)?.message === GONE) continue;
      out.failed++; out.errors[i.id] = e; held.add(i.group);
      // signed out, or somebody else signed in, while it was on its way: that answer says nothing about the work
      const other = !(await mine()); const no = !other && isRefusal(e);
      if (no) await takeBack(i);
      if (!asked && !no) Object.assign(i, before);      // nothing new is known about work the server already refused
      if (no || !i.refused) { i.refused = no; i.lastError = (e as Error)?.message || (e as { code?: string })?.code || "error"; }
      await keep().catch(() => undefined);
      if (other) break;
      if (errorCode(e) === "NETWORK" && ++silent >= 2) break;      // no connection: the rest would only wait for the same time-out
    }
  }
  return out;
}
