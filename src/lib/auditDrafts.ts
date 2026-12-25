/* Answers of an audit in progress, kept on this device (IndexedDB, like the inspection drafts) until the server has them.
   Photos have records of their own: they are written once, not again with every letter typed. */
import { delMany, del, get, set } from "idb-keyval";
import type { Answer, SnapItem } from "./auditRules";
import { packFile, unpackFile, type KeptFile } from "./keptFile";

export type ItemState = { value: string; note: string; saved: string[]; files: File[] };
export interface AuditForm { st: Record<string, ItemState>; notes: string; fault: boolean; faultDesc: string }
/** base = updated_at of the server's audit these answers started from (null: never saved on the server) */
/** sent = what was sent first under this client_id, and when, while no answer has come yet */
export interface LocalDraft { form: AuditForm; client_id: string; base: string | null; at: number; sent?: { print: string; at: number } | null }
type StoredItem = Omit<ItemState, "files"> & { fileIds: string[] };
interface Stored extends Omit<LocalDraft, "form"> { form: Omit<AuditForm, "st"> & { st: Record<string, StoredItem> } }

/** one draft per person and audit; an audit not saved yet is known by its unit, template and fault */
export const auditDraftKey = (owner: string, a: { audit?: string | null; asset: string; template?: string; fault?: string | null }) =>
  `auditdraft:${owner}:${a.audit ?? `new:${a.asset}:${a.template ?? ""}:${a.fault ?? ""}`}`;

const idOf = new WeakMap<File, string>();
const idsOf = (s: Stored | undefined) => (s ? Object.values(s.form.st).flatMap((x) => x.fileIds) : []);

// one operation at a time: a late save must never bring back a draft that was just removed
let last: Promise<unknown> = Promise.resolve();
function inTurn<T>(f: () => Promise<T>): Promise<T> { const p = last.then(f); last = p.catch(() => undefined); return p; }

export const auditDrafts = {
  load: (key: string) => inTurn(async (): Promise<LocalDraft | null> => {
    const s = await get<Stored>(key);
    if (!s) return null;
    const st: Record<string, ItemState> = {};
    for (const [id, { fileIds, ...x }] of Object.entries(s.form.st)) {
      const files = await Promise.all(fileIds.map((x) => get<KeptFile | File>(x).then((k) => k && unpackFile(k) as File).catch(() => undefined)));   // one unreadable photo must not hide the answers
      files.forEach((f, i) => { if (f) idOf.set(f, fileIds[i]); });
      st[id] = { ...x, files: files.filter((f): f is File => !!f) };
    }
    return { ...s, form: { ...s.form, st } };
  }),
  /** Saves everything it can; throws when something could not be kept (no space, no storage). */
  save: (key: string, d: Omit<LocalDraft, "at">) => inTurn(async () => {
    const before = idsOf(await get<Stored>(key)); const st: Record<string, StoredItem> = {}; let failed: unknown = null;
    for (const [id, { files, ...x }] of Object.entries(d.form.st)) {
      const fileIds: string[] = [];
      for (const f of files) {
        const fid = idOf.get(f) ?? `${key}:photo:${Date.now()}-${Math.random()}`;
        try { if (!before.includes(fid)) await set(fid, await packFile(f)); idOf.set(f, fid); fileIds.push(fid); } catch (e) { failed = e; }
      }
      st[id] = { ...x, fileIds };
    }
    const next: Stored = { ...d, form: { ...d.form, st }, at: Date.now() };
    await set(key, next);
    const now = idsOf(next); await delMany(before.filter((x) => !now.includes(x)));
    if (failed) throw failed;
  }),
  /** the photo records of a draft, once everything asked before is written */
  photoKeys: (key: string) => inTurn(async () => idsOf(await get<Stored>(key))),
  remove: (key: string) => inTurn(async () => { const ids = idsOf(await get<Stored>(key)); await del(key); await delMany(ids); }),
};

/** Was the audit saved on the server (from another device, or a save whose answer was lost) after this draft was started? */
export const draftIsStale = (d: LocalDraft | null, serverUpdatedAt: string | null) => !!d && d.base !== serverUpdatedAt;

/** What the form opens with: the server's answers, replaced by those kept on this device. */
export function startForm(items: SnapItem[], server: { answers: Answer[]; notes: string | null; updated_at: string } | undefined, draft: LocalDraft | null): AuditForm {
  const stale = draftIsStale(draft, server?.updated_at ?? null);
  const st = Object.fromEntries(items.map((it): [string, ItemState] => {
    const a = server?.answers.find((x) => x.item_id === it.id); const l = draft?.form.st[it.id];
    if (!l) return [it.id, { value: a?.value ?? "", note: a?.note ?? "", saved: a?.photos ?? [], files: [] }];
    // the template may have changed since: an answer that is no longer offered is asked again
    const offered = it.answer === "choice" ? it.choices ?? [] : it.answer === "pass_fail" ? ["pass", "fail", "na"] : null;
    return [it.id, { ...l, value: offered && !offered.includes(l.value) ? "" : l.value,
      saved: stale ? [...new Set([...(a?.photos ?? []), ...l.saved])] : l.saved }];   // photos added on the server meanwhile are never dropped silently
  }));
  return { st, notes: draft ? draft.form.notes : server?.notes ?? "", fault: draft?.form.fault ?? false, faultDesc: draft?.form.faultDesc ?? "" };
}
