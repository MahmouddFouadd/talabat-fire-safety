import { useEffect, useMemo, useRef, useState } from "react";
import { TypeName } from "../../components/TypeName";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { FilterBar } from "../../components/FilterBar";
import { unitDepts, useDeptInfo, useDepartments, useScope } from "../../lib/filters";
import { Shell } from "../../components/Shell";
import { Empty, ErrorBox, Field, Kpi, Loading, Pager, useConfirm, useErrorToast, useToast } from "../../components/ui";
import { Icon } from "../../components/icons";
import { PhotoPicker, PhotoStrip } from "../../components/Photos";
import { useSettings, useStores } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useCan, useMyAccess } from "../../lib/access";
import { currentStore, useAssets } from "../../lib/maint";
import { auditDraftKey, auditDrafts, draftIsStale, startForm, type ItemState, type LocalDraft } from "../../lib/auditDrafts";
import { discardPhotos, newAddresses, newId, uploadPhotos } from "../../lib/photos";
import { printOf } from "../../lib/sentOnce";
import { useOutbox } from "../../lib/outbox";
import { enqueueWork, inTime, listWork, onReopened, removeWork, sendUnkept, takeWanted, type WorkResult } from "../../lib/work";
import { WaitingHere } from "../../components/WorkNotes";
import { errorCode } from "../../lib/errors";
import { qm } from "../../lib/fill";
import { useI18n, type TKey } from "../../lib/i18n";
import { useWhen } from "../maint/Faults";
import {
  AUDIT_PAGE, AUDIT_STATUSES, isFail, readingText, templateFits, useAuditCounts, useAuditMutations, useAuditPage, useAuditTemplates, useChecklistAudit, validateAnswers,
  type AuditResult, type AuditStatus, type AuditView, type ChecklistAudit, type SnapItem,
} from "../../lib/audits";
import type { Asset, Role } from "../../lib/types";

const STATUS_PILL: Record<AuditStatus, string> = { draft: "p-none", submitted: "p-warn", returned: "p-bad", approved: "p-ok", closed: "p-info" };
const RESULT_PILL: Record<AuditResult, string> = { ok: "p-ok", remarks: "p-warn", fault: "p-bad" };
export function AuditStatusPill({ s }: { s: AuditStatus }) { const { t } = useI18n(); return <span className={`pill ${STATUS_PILL[s]}`} data-status={s}>{t(`as_${s}` as TKey)}</span>; }
export function AuditResultPill({ r }: { r: AuditResult | null }) { const { t } = useI18n(); return r ? <span className={`pill ${RESULT_PILL[r]}`} data-result={r}>{t(`ar_${r}` as TKey)}</span> : null; }

/** roles that perform audits (each built-in technician on the department linked to its role; admin: all) */
export const canAudit = (role: Role | undefined) => role === "admin" || role === "refrigeration_tech" || role === "ac_tech";

/* ═════════ list ═════════ */
/** Audits the user may see (RLS): technician → their zones and their own; branch manager → their branch; admin → all.
    ?status= filters; admins land on "waiting for review" from the dashboard / notifications. */
export default function AuditList() {
  const { t, nf, lang } = useI18n(); const { staff } = useAuth(); const can = useCan(); const when = useWhen(); const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const performs = canAudit(staff?.role) || can("audits.perform");
  const reviews = staff?.role === "admin" || staff?.role === "maintenance_manager" || (!performs && can("audits.approve"));
  const view = (["mine", ...AUDIT_STATUSES] as const).find((v) => v === sp.get("status")) ?? null;
  const page = Math.max(0, Math.trunc(Number(sp.get("page"))) || 0);
  // the search lives in the URL (?q=) together with the other filters, so a reload or "back" keeps it
  const urlQ = sp.get("q") ?? "";
  const [qtext, setQ] = useState(urlQ); const [search, setSearch] = useState(urlQ);
  const qApplied = useRef(urlQ); const latestSp = useRef(sp); latestSp.current = sp;
  useEffect(() => {
    if (qApplied.current === urlQ) return;
    qApplied.current = urlQ; setQ(urlQ); setSearch(urlQ);
  }, [urlQ]);
  useEffect(() => {
    const v = qtext.trim();
    if (v === qApplied.current) return;
    const id = setTimeout(() => {
      qApplied.current = v; setSearch(v);
      const cur = latestSp.current; const n = new URLSearchParams(cur);
      if (v) n.set("q", v); else n.delete("q");
      if (n.toString() !== cur.toString()) setSp(n, { replace: true });
    }, 300);
    return () => clearTimeout(id);
  }, [qtext]);
  const depts = useDepartments();
  const scope = useScope(depts.isLoading ? undefined : unitDepts(depts.data, true).map((d) => d.code));
  const where = { category: scope.dept, zone: scope.zone, store: scope.store, asset: scope.asset }; const me = staff?.id ?? "";
  const list = useAuditPage(where, view, search, page, me); const counts = useAuditCounts(where, me);
  const count = (v: AuditStatus | "mine" | "all") => (counts.error ? null : counts.data?.[v] ?? null);
  const put = (k: "status" | "page", v: string | null) => { const n = new URLSearchParams(sp); n.delete("page"); if (v) n.set(k, v); else n.delete(k); setSp(n, { replace: true }); };
  const setStatus = (v: AuditView) => put("status", v);
  const gone = page > 0 && (list.error as { code?: string } | null)?.code === "PGRST103";   // the list became shorter than this page
  useEffect(() => { if (gone) put("page", null); }, [gone]);
  const chips: [AuditView, string, number | null][] = [[null, t("allStatuses"), count("all")], ...(performs ? [["mine", t("auditDrafts"), count("mine")] as [AuditView, string, number | null]] : []),
    ...AUDIT_STATUSES.map((v): [AuditView, string, number | null] => [v, t(`as_${v}` as TKey), count(v)])];
  const title = staff?.role === "branch_manager" ? t("branchAudits") : t("checklistAudits");
  return (
    <Shell title={title} actions={performs ? <Link className="btn pri" to="/audits/new" data-testid="new-audit"><Icon name="plus" size={16} />{t("newAudit")}</Link> : undefined}>
      {staff?.role !== "branch_manager" && <FilterBar sources={["assets"]} testId="audits-filter" moreCount={view ? 1 : 0} moreKeys={["status"]} />}
      {!!counts.error && <ErrorBox error={counts.error} onRetry={() => counts.refetch()} />}
      {/* a phone shows the same counts once, on the status buttons under them */}
      <div className="grid g4 desk-only" style={{ marginBottom: 12 }}>
        {reviews ? <Kpi dot="warn" label={t("pendingReview")} value={count("submitted")} onClick={() => setStatus("submitted")} />
          : performs && <Kpi dot="info" label={t("auditDrafts")} value={count("mine")} onClick={() => setStatus("mine")} />}
        <Kpi dot="bad" label={t("as_returned")} value={count("returned")} onClick={() => setStatus("returned")} />
        <Kpi dot="ok" label={t("as_approved")} value={count("approved")} onClick={() => setStatus("approved")} />
        <Kpi dot="info" label={t("as_closed")} value={count("closed")} onClick={() => setStatus("closed")} />
      </div>
      <div className="card glass" style={{ padding: 12, marginBottom: 12, display: "grid", gap: 10 }}>
        <div className="chips" role="group" aria-label={t("status")} data-testid="audit-status">
          {chips.map(([v, label, n]) => (
            <button key={v ?? "all"} type="button" className="chip" aria-pressed={view === v} onClick={() => setStatus(v)}>{label} ({n === null ? "—" : nf(n)})</button>
          ))}
        </div>
        <input className="input" type="search" placeholder={t("search")} value={qtext} onChange={(e) => { setQ(e.target.value); if (page) put("page", null); }} aria-label={t("search")} />
      </div>
      {list.isLoading || gone ? <Loading /> : list.error || !list.data ? <ErrorBox error={list.error ?? new Error("Failed to fetch")} onRetry={() => list.refetch()} /> : (
        <>
          {list.data.rows.length === 0 ? <Empty text={t(view || search || scope.active ? "au_noMatch" : "noAudits")} /> : (
            <div className="rowlist" data-testid="audit-list" aria-busy={list.isPlaceholderData}>
              {list.data.rows.map((a) => (
                <button key={a.id} type="button" className="rowitem one" onClick={() => nav(`/audits/${a.id}`)}>
                  <span className="rowhead"><span><b className="num">{a.asset_label}</b> · <span className="num">{a.store_code}</span></span><span className="pills"><AuditResultPill r={a.result} /><AuditStatusPill s={a.status} /></span></span>
                  <span>{lang === "ar" ? a.template_name_ar : a.template_name_en}</span>
                  <span className="code">{a.audit_code} · {a.performer_name} · {when(a.submitted_at ?? a.updated_at)}</span>
                </button>
              ))}
            </div>
          )}
          <Pager page={page} count={list.data.count} size={AUDIT_PAGE} onPage={(p) => put("page", p ? String(p) : null)} />
        </>
      )}
    </Shell>
  );
}

/* ═════════ new audit: branch → unit → template, then the checklist ═════════ */
export function AuditNew() {
  const { t, lang } = useI18n(); const { staff } = useAuth(); const can = useCan();
  const [sp, setSp] = useSearchParams();
  const stores = useStores(); const assets = useAssets(null); const tpls = useAuditTemplates();
  const dinfo = useDeptInfo(); const category = dinfo.ofRole(staff?.role);   // a built-in technician works on their department
  const assetId = sp.get("asset"); const tplId = sp.get("template"); const faultId = sp.get("fault");
  const activeStores = useMemo(() => new Map((stores.data ?? []).filter((s) => s.active).map((s) => [s.store_code, s])), [stores.data]);
  const units = useMemo(() => (assets.data ?? []).filter((a) => a.active && activeStores.has(a.store_code) && (!category || a.category === category)), [assets.data, activeStores, category]);
  const [store, setStore] = useState<string | null>(null);
  const [qs, setQs] = useState("");
  const asset = units.find((a) => a.id === assetId) ?? null;
  const set = (k: string, v: string | null) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); if (k === "asset") { n.delete("template"); if (v !== assetId) n.delete("fault"); } setSp(n, { replace: true }); };

  if (!canAudit(staff?.role) && !can("audits.perform")) return <Shell title={t("newAudit")}><ErrorBox error={new Error("NOT_AUTHORIZED")} /></Shell>;
  if (stores.isLoading || assets.isLoading || tpls.isLoading) return <Shell title={t("newAudit")}><Loading /></Shell>;
  const err = stores.error ?? assets.error ?? tpls.error;
  if (err) return <Shell title={t("newAudit")}><ErrorBox error={err} onRetry={() => [stores, assets, tpls].forEach((x) => { if (x.error) void x.refetch(); })} /></Shell>;

  const tpl = asset && tplId ? (tpls.data ?? []).find((x) => x.id === tplId && templateFits(x, asset.category, asset.type_code)) : null;
  if (asset && tpl) {
    const items: SnapItem[] = (tpl.audit_template_items ?? []).map((i) => ({ id: i.id!, label_ar: i.label_ar, label_en: i.label_en, answer: i.answer, choices: i.choices,
      unit: i.unit, min: i.min_value, max: i.max_value, required: i.required, photo: i.photo, note_on_fail: i.note_on_fail }));
    return (
      <Shell title={`${lang === "ar" ? tpl.name_ar : tpl.name_en} — ${asset.label}`}>
        <AuditHead asset={asset} storeName={activeStores.get(asset.store_code)?.name} />
        {faultId && <div className="banner info" data-testid="audit-for-fault">{t("au_forFault")}</div>}
        <AuditEditor key={`${asset.id}:${tpl.id}:${faultId ?? ""}`} name={`${lang === "ar" ? tpl.name_ar : tpl.name_en} — ${asset.label}`} items={items} asset={asset} templateId={tpl.id} relatedFault={faultId} />
      </Shell>
    );
  }

  const storeCodes = [...new Set(units.map((u) => u.store_code))].sort();
  const pickedStore = store ?? (asset ? asset.store_code : storeCodes.length === 1 ? storeCodes[0] : null);
  const fits = asset ? (tpls.data ?? []).filter((x) => templateFits(x, asset.category, asset.type_code))
    .sort((a, b) => (faultId ? Number(b.kind === "fault_linked") - Number(a.kind === "fault_linked") : 0)) : [];
  const s = qs.trim().toLowerCase();
  return (
    <Shell title={t("newAudit")}>
      {units.length === 0 ? <Empty text={t("noScopeUnits")} /> : (
        <div className="grid" style={{ maxWidth: 760 }} data-testid="audit-new">
          <section className="card glass" style={{ padding: 14 }}>
            <div className="q">{t("stepStore")}</div>
            {storeCodes.length > 8 && <input className="input" type="search" placeholder={t("search")} value={qs} onChange={(e) => setQs(e.target.value)} aria-label={t("search")} style={{ marginBottom: 8 }} />}
            <div className="chips" role="group" aria-label={t("chooseStore")}>
              {storeCodes.filter((c) => !s || c.toLowerCase().includes(s) || (activeStores.get(c)?.name ?? "").toLowerCase().includes(s)).map((c) => (
                <button key={c} type="button" className="chip" aria-pressed={pickedStore === c} onClick={() => { setStore(c); set("asset", null); }} data-testid={`pick-store-${c}`}>
                  {activeStores.get(c)?.name ?? c} <span className="code">{c}</span>
                </button>
              ))}
            </div>
          </section>
          {pickedStore && (
            <section className="card glass" style={{ padding: 14 }}>
              <div className="q">{t("stepAsset")}</div>
              <div className="chips" role="group" aria-label={t("chooseAsset")}>
                {units.filter((u) => u.store_code === pickedStore).map((u) => (
                  <button key={u.id} type="button" className="chip" aria-pressed={assetId === u.id} onClick={() => set("asset", u.id)} data-testid={`pick-asset-${u.label}`}>{u.label}</button>
                ))}
              </div>
            </section>
          )}
          {asset && (
            <section className="card glass" style={{ padding: 14 }}>
              <div className="q">{t("stepTemplate")}</div>
              {faultId && <div className="banner info" data-testid="audit-for-fault">{t("au_forFault")}</div>}
              {fits.length === 0 ? <Empty text={t("noTemplates")} /> : (
                <div className="rowlist">
                  {fits.map((x) => (
                    <button key={x.id} type="button" className="rowitem" onClick={() => set("template", x.id)} data-testid="pick-template">
                      <span style={{ minWidth: 0, textAlign: "start" }}><b>{lang === "ar" ? x.name_ar : x.name_en}</b>
                        <br /><span className="code">{t(`tk_${x.kind}` as TKey)} · {t("itemsCount")}: {x.audit_template_items?.length ?? 0}{x.requires_review ? ` · ${t("tplReview")}` : ""}
                        {x.kind === "fault_linked" && !faultId ? ` · ${t("au_openFromFault")}` : ""}</span></span>
                      <Icon name="check" size={18} />
                    </button>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </Shell>
  );
}

function AuditHead({ asset, storeName }: { asset: Pick<Asset, "id" | "store_code" | "type_code">; storeName?: string }) {
  const { t } = useI18n();
  return (
    <p className="muted" style={{ marginTop: 0, display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
      {storeName ?? asset.store_code} <span className="code num">{asset.store_code}</span> · <TypeName code={asset.type_code} />
      <Link to={`/asset/${asset.id}`} className="btn" style={{ marginInlineStart: "auto", minHeight: 34, padding: "4px 12px" }}><Icon name="timeline" size={14} />{t("unitHistory")}</Link>
    </p>
  );
}

/* ═════════ the checklist (new, draft or returned audit) ═════════ */
interface EditorProps { name: string; items: SnapItem[]; asset: Pick<Asset, "id" | "store_code">; templateId?: string; relatedFault?: string | null; audit?: ChecklistAudit }

/** Opens with the answers kept on this device, if there are any. */
function AuditEditor(p: EditorProps) {
  const { staff } = useAuth();
  const key = auditDraftKey(staff?.id ?? "", { audit: p.audit?.id, asset: p.asset.id, template: p.templateId, fault: p.relatedFault });
  const [draft, setDraft] = useState<LocalDraft | null>(); const [round, setRound] = useState(0); const [again, setAgain] = useState(0);
  // finished before and not sent yet: what waits is shown, not a second empty form
  const group = p.audit ? `checklist:${p.audit.id}` : ""; const [found, setFound] = useState(false);
  const waiting = useOutbox().work.some((i) => i.group === group) && found;
  useEffect(() => onReopened((k) => { if (k === key) setAgain((n) => n + 1); }), [key]);
  useEffect(() => {
    let on = true;
    void takeWanted(key).catch(() => undefined).then(() => Promise.all([auditDrafts.load(key).catch(() => null), listWork(staff?.id ?? "").catch(() => [])])).then(([d, w]) => {
      if (on) { setDraft(d); setFound(!!group && w.some((i) => i.group === group)); setRound((n) => n + 1); }
    });
    return () => { on = false; };
  }, [key, again]);
  if (draft === undefined) return <Loading />;
  if (waiting) return <WaitingHere match={(i) => i.group === group} />;
  return <AuditForm key={round} {...p} draftKey={key} draft={draft} onDiscarded={() => { setDraft(null); setRound(round + 1); }} />;
}

function AuditForm({ name, items, asset, templateId, relatedFault, audit, draftKey, draft, onDiscarded }: EditorProps & { draftKey: string; draft: LocalDraft | null; onDiscarded: () => void }) {
  const { t, lang } = useI18n(); const nav = useNavigate(); const toast = useToast(); const toastErr = useErrorToast(); const { ask, node } = useConfirm(); const when = useWhen();
  const settings = useSettings(); const { save } = useAuditMutations(); const { staff } = useAuth(); const outbox = useOutbox(); const stores = useStores();
  const maxPh = Number(settings.data?.audit_max_photos ?? 4) || 4;
  const allowDrafts = settings.data?.audit_allow_drafts !== false;
  // an existing audit always resends its own client id: a retry of a lost answer is recognised, never duplicated
  const cid = useRef(audit?.client_id ?? draft?.client_id ?? newId());
  const sent = useRef<LocalDraft["sent"]>(draft?.sent ?? null); const [first, setFirst] = useState<string | null>(null);
  const [start] = useState(() => startForm(items, audit, draft));
  const [st, setSt] = useState(start.st); const [notes, setNotes] = useState(start.notes);
  const [fault, setFault] = useState(start.fault); const [faultDesc, setFaultDesc] = useState(start.faultDesc);
  const [restored, setRestored] = useState(!!draft); const [stale] = useState(() => draftIsStale(draft, audit?.updated_at ?? null));
  const [tried, setTried] = useState(false); const [busy, setBusy] = useState<string | null>(null); const [dirty, setDirty] = useState(false);
  const upd = (id: string, p: Partial<ItemState>) => { setSt((s) => ({ ...s, [id]: { ...s[id], ...p } })); setDirty(true); };
  const errs = validateAnswers(items, Object.fromEntries(items.map((it) => [it.id, { value: st[it.id].value, note: st[it.id].note, photoCount: st[it.id].saved.length + st[it.id].files.length }])));
  const failed = items.filter((it) => isFail(it, st[it.id].value));
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", h); return () => window.removeEventListener("beforeunload", h);
  }, [dirty]);

  // every change is kept on this device: shortly after typing, and at once when the screen or the app is left
  const live = useRef({ dirty, keep: async () => false }); const told = useRef(false); const shown = useRef(true); const sending = useRef(false);
  useEffect(() => {
    live.current = { dirty, keep: async () => {
      if (sending.current) return false;
      return auditDrafts.save(draftKey, { form: { st, notes, fault, faultDesc }, client_id: cid.current, base: audit?.updated_at ?? null, sent: sent.current })
        .then(() => true, () => { if (!told.current) { told.current = true; toast(t("au_notKept"), "bad"); } return false; });
    } };
  });
  useEffect(() => {
    if (!dirty) return;
    const id = setTimeout(() => live.current.keep(), 400); return () => clearTimeout(id);
  }, [dirty, st, notes, fault, faultDesc]);
  useEffect(() => {
    shown.current = true;
    const flush = () => { if (live.current.dirty) live.current.keep(); };
    const hidden = () => { if (document.visibilityState === "hidden") flush(); };
    document.addEventListener("visibilitychange", hidden);
    return () => { document.removeEventListener("visibilitychange", hidden); shown.current = false; flush(); };
  }, []);
  async function discard() {
    if (!(await ask(t("au_discardAsk"), true))) return;
    live.current.dirty = false; setDirty(false);
    await auditDrafts.remove(draftKey).catch(() => undefined);
    onDiscarded();
  }
  async function dropSaved(it: SnapItem, path: string) {
    if (!(await ask(`${t("au_dropPhoto")} ${lang === "ar" ? it.label_ar : it.label_en}${qm(lang)}`, true))) return;
    setSt((s) => ({ ...s, [it.id]: { ...s[it.id], saved: s[it.id].saved.filter((x) => x !== path) } })); setDirty(true);
  }

  /** Finished: kept on the device first, then sent; it is sent by itself when there is no internet now. */
  async function submitKept(print: string) {
    if (!staff) return;
    const answers = items.map((it) => ({ item_id: it.id, value: st[it.id].value.trim() || null, note: st[it.id].note.trim() || null, photos: st[it.id].saved }));
    const files = Object.fromEntries(items.map((it) => [`q:${it.id}`, st[it.id].files]));
    const form = { st: Object.fromEntries(items.map((it) => [it.id, { value: st[it.id].value, note: st[it.id].note, saved: st[it.id].saved }])), notes, fault, faultDesc };
    setBusy(t("sending")); sending.current = true;
    const progress = (d: number, n: number) => { if (shown.current) setBusy(`${t("uploading")} ${d}/${n}`); };
    const refused = (e: unknown) => { sending.current = false; live.current.keep(); toastErr(e); };
    try {
      const { item, kept } = await enqueueWork({ owner: staff.id, kind: "checklist", draft: draftKey, group: `checklist:${audit?.id ?? cid.current}`,
        open: audit ? `/audits/${audit.id}` : `/audits/new?asset=${asset.id}&template=${templateId}${relatedFault ? `&fault=${relatedFault}` : ""}`,
        place: { label: name, asset: asset.id, store: asset.store_code, storeName: stores.data?.find((x) => x.store_code === asset.store_code)?.name },
        fields: { form, client_id: cid.current, base: audit?.updated_at ?? null },
        body: { client_id: cid.current, id: audit?.id ?? null, template_id: templateId, asset_id: asset.id, related_fault_id: relatedFault ?? null, answers, notes: notes.trim() || null,
          create_fault: fault && failed.length > 0, fault_description: fault ? faultDesc.trim() || null : null } }, files);
      let r: WorkResult | null = null;
      if (kept) {
        live.current.dirty = false;
        const f = navigator.onLine ? await inTime(outbox.sendNow(item.id, progress)) : null;
        r = f?.results[item.id] ?? null;
        const left = !r && f?.errors[item.id] ? await outbox.peek(item.id) : undefined;
        // the answers are still in this form: kept as its draft again before the waiting copy goes
        if (left?.refused && shown.current && f) { sending.current = false; if (await live.current.keep()) await removeWork(left); toastErr(f.errors[item.id]); return; }
      } else {
        try { r = await sendUnkept(item, progress); } catch (e) { refused(errorCode(e) === "NETWORK" ? new Error("STORAGE_FULL") : e); return; }
        live.current.dirty = false; await auditDrafts.remove(draftKey).catch(() => undefined);
      }
      // answers changed after a send of an older app version whose answer was lost: only that first version is on the server
      if (r?.replayed && sent.current && sent.current.print !== print) {
        newAddresses(items.flatMap((it) => st[it.id].files)); sent.current = null; setFirst(r.id);
        if (!audit) cid.current = newId();
        sending.current = false; live.current.keep(); return;
      }
      setDirty(false); setRestored(false);
      toast(r ? (r.fault_code ? `${t("auditSent")} · ${r.fault_code}` : t("auditSent")) : t("wk_kept"), "ok");
      if (shown.current) nav(r ? `/audits/${r.id}` : "/audits", { replace: true });
    } catch (e) { refused(e); }
    finally { if (shown.current) setBusy(null); }
  }

  async function send(submit: boolean) {
    setTried(true);
    if (busy) return;
    if (submit && Object.keys(errs).length) { toast(t("needsFix"), "bad"); return; }
    const print = printOf([submit, notes.trim(), fault, fault ? faultDesc.trim() : "", items.map((it) => [st[it.id].value.trim(), st[it.id].note.trim(), st[it.id].saved])], items.flatMap((it) => st[it.id].files));
    live.current.keep();   // kept before sending: the app may be closed while it waits
    if (submit) { await submitKept(print); return; }
    const uploaded: string[] = [];
    try {
      const total = items.reduce((n, it) => n + st[it.id].files.length, 0); let done = 0;
      // the unit may have moved to another branch since the audit was started
      const store = total ? await currentStore(asset.id) : asset.store_code;
      const answers: { item_id: string; value: string | null; note: string | null; photos: string[] }[] = [];
      for (const it of items) {
        const s = st[it.id];
        let paths: string[] = [];
        if (s.files.length) {
          setBusy(`${t("uploading")} ${done}/${total}`);
          paths = await uploadPhotos(store, asset.id, s.files, () => { done += 1; setBusy(`${t("uploading")} ${done}/${total}`); });
          uploaded.push(...paths);
        }
        answers.push({ item_id: it.id, value: s.value.trim() || null, note: s.note.trim() || null, photos: [...s.saved, ...paths] });
      }
      setBusy(t("sending"));
      const r = await save.mutateAsync({ client_id: cid.current, id: audit?.id ?? null, template_id: templateId, asset_id: asset.id, related_fault_id: relatedFault ?? null,
        answers, notes: notes.trim() || null, submit: false, create_fault: false, fault_description: null });
      // the uploaded photos belong to the audit now: saving again must not send them a second time
      setSt((cur) => Object.fromEntries(Object.entries(cur).map(([id, x]): [string, ItemState] => [id, { ...x, saved: answers.find((a) => a.item_id === id)?.photos ?? x.saved, files: [] }])));
      live.current.dirty = false; setDirty(false); setRestored(false);
      await auditDrafts.remove(draftKey).catch(() => undefined);
      toast(t("auditDraftSaved"), "ok");
      if (shown.current) nav(`/audits/${r.id}`, { replace: true });
    } catch (x) {
      // no answer: the server may have saved it, or still be saving. The id and the photos stay for the next try.
      if (errorCode(x) !== "NETWORK") await discardPhotos(uploaded);
      toastErr(errorCode(x) === "NETWORK" ? new Error("NETWORK") : x);
    } finally { setBusy(null); }
  }

  return (
    <div className="grid" style={{ maxWidth: 720 }} data-testid="audit-editor">
      {!audit && <WaitingHere off={!!busy} match={(i) => i.kind === "checklist" && i.place.asset === asset.id} />}
      {audit?.status === "returned" && audit.review_note && (
        <div className="banner bad" style={{ margin: 0 }} data-testid="returned-note"><b>{t("as_returned")}:</b> {audit.review_note} <span className="code">— {audit.reviewer_name}</span></div>
      )}
      {first && (
        <div className="banner warn" role="alert" style={{ margin: 0 }} data-testid="first-version-kept">
          <span>{t(audit ? "au_firstKeptSame" : "au_firstKept")}</span><Link className="btn" to={`/audits/${first}`}>{t("au_firstOpen")}</Link>
        </div>
      )}
      {restored && draft && (
        <div className="banner info" style={{ margin: 0 }} data-testid="draft-restored">
          <span>{t("au_restored")} <span className="code">({when(new Date(draft.at).toISOString())})</span>{stale && audit ? <><br />{t("au_restoredStale")}</> : null}</span>
          <button type="button" className="btn" disabled={!!busy} onClick={discard} data-testid="draft-discard">{t("au_discard")}</button>
        </div>
      )}
      <fieldset className="plain grid" disabled={!!busy}>
      {items.map((it, idx) => {
        const s = st[it.id]; const e = tried ? errs[it.id] : undefined; const fail = isFail(it, s.value);
        const label = lang === "ar" ? it.label_ar : it.label_en;
        return (
          <section key={it.id} className="card glass" style={{ padding: 14, display: "grid", gap: 8, borderColor: e ? "var(--alarm)" : undefined }} data-testid={`audit-item-${idx + 1}`}>
            <div className="q" style={{ margin: 0 }}>{idx + 1}. {label} {it.required && <b style={{ color: "var(--alarm)" }}>*</b>}</div>
            {it.answer === "pass_fail" && (
              <div className="chips" role="radiogroup" aria-label={label}>
                {(["pass", "fail", "na"] as const).map((v) => (
                  <button key={v} type="button" role="radio" aria-checked={s.value === v} aria-pressed={s.value === v} className={`chip ${v === "fail" ? "c-bad" : v === "pass" ? "c-ok" : ""}`}
                    onClick={() => upd(it.id, { value: s.value === v ? "" : v })}>{t(`ans_${v}` as TKey)}</button>
                ))}
              </div>
            )}
            {it.answer === "number" && (
              <Field label={`${t("reading")}${it.unit ? ` (${it.unit})` : ""}`} hint={it.min != null || it.max != null ? `${t("range")}: ${it.min ?? "—"} … ${it.max ?? "—"}` : undefined}>
                <input className="input num" inputMode="decimal" dir="ltr" maxLength={20} value={s.value} onChange={(x) => upd(it.id, { value: readingText(x.target.value) })} />
              </Field>
            )}
            {it.answer === "text" && <textarea className="input" maxLength={1000} value={s.value} onChange={(x) => upd(it.id, { value: x.target.value })} aria-label={label} />}
            {it.answer === "choice" && (
              <div className="chips" role="radiogroup" aria-label={label}>
                {(it.choices ?? []).map((c) => (
                  <button key={c} type="button" role="radio" aria-checked={s.value === c} aria-pressed={s.value === c} className="chip" onClick={() => upd(it.id, { value: s.value === c ? "" : c })}>{c}</button>
                ))}
              </div>
            )}
            {fail && it.answer === "number" && <div className="banner warn" style={{ margin: 0 }}>{t("outOfRange")}</div>}
            {(fail || s.note || it.answer !== "text") && (
              <Field label={`${t("itemNote")}${fail && it.note_on_fail ? " *" : ""}`}>
                <textarea className="input" rows={2} style={{ minHeight: 56 }} maxLength={1000} value={s.note} onChange={(x) => upd(it.id, { note: x.target.value })} />
              </Field>
            )}
                        {it.photo !== "none" && (
              <>
                {s.saved.length > 0 && (
                  <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                    {s.saved.map((p) => (
                      <div key={p} className="saved-photo">
                        <PhotoStrip paths={[p]} label={label} />
                        <button type="button" className="iconbtn" aria-label={`${t("removePhoto")} — ${label}`} onClick={() => dropSaved(it, p)} data-testid={`audit-saved-x-${idx + 1}`}>×</button>
                      </div>
                    ))}
                  </div>
                )}
                {s.saved.length < maxPh && (
                  <PhotoPicker files={s.files} onChange={(v) => upd(it.id, { files: v })} max={maxPh - s.saved.length}
                    min={!s.saved.length && (it.photo === "required" || (it.photo === "on_fail" && fail)) ? 1 : 0} label={t("itemPhotos")} testId={`audit-photo-${idx + 1}`} />
                )}
              </>
            )}
            {e && <div className="banner bad" style={{ margin: 0 }}>{e === "INVALID_NUMBER" ? t("readingNumber") : t(e)}</div>}
          </section>
        );
      })}
      <section className="card glass" style={{ padding: 14, display: "grid", gap: 10 }}>
        <Field label={t("generalNotes")}><textarea className="input" maxLength={2000} value={notes} onChange={(x) => { setNotes(x.target.value); setDirty(true); }} /></Field>
        {failed.length > 0 && !audit?.fault_id && (
          <>
            <div className="banner warn" style={{ margin: 0 }}>{t("failedItems")}: {failed.map((it) => (lang === "ar" ? it.label_ar : it.label_en)).join("، ")}</div>
            <label className="check"><input type="checkbox" checked={fault} onChange={(x) => { setFault(x.target.checked); setDirty(true); }} data-testid="open-fault" />{t("openFault")}</label>
            {fault && (
              <>
                <p className="code" style={{ margin: 0 }}>{t("openFaultHint")}</p>
                <Field label={t("faultDescOptional")}><textarea className="input" maxLength={2000} value={faultDesc} onChange={(x) => { setFaultDesc(x.target.value); setDirty(true); }} /></Field>
              </>
            )}
          </>
        )}
      </section>
      </fieldset>
      {node}
      {tried && Object.keys(errs).length > 0 && <div className="banner bad" style={{ margin: 0 }}>{t("needsFix")}</div>}
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        <button className="btn pri lg" style={{ flex: 2 }} disabled={!!busy} onClick={() => send(true)} data-testid="audit-submit">
          <Icon name="check" size={18} />{busy ?? (fault && failed.length ? t("submitAuditFault") : t("submitAudit"))}
        </button>
        {allowDrafts && <button className="btn lg" style={{ flex: 1 }} disabled={!!busy} onClick={() => send(false)} data-testid="audit-draft">{t("saveDraft")}</button>}
      </div>
    </div>
  );
}

/* ═════════ one audit: edit (own draft / returned), view, review ═════════ */
export function AuditPage() {
  const { id } = useParams();
  const { t, lang } = useI18n(); const { staff } = useAuth(); const when = useWhen();
  const d = useChecklistAudit(id); const stores = useStores(); const settings = useSettings(); const can = useCan(); const access = useMyAccess();
  if (d.isLoading) return <Shell title={t("checklistAudits")}><Loading /></Shell>;
  if (d.error || !d.data) return <Shell title={t("checklistAudits")}><ErrorBox error={d.error ?? new Error("AUDIT_NOT_FOUND")} onRetry={() => d.refetch()} /></Shell>;
  const { audit: a, events } = d.data;
  // same rule as the server: the admin, the manager when Settings allow it, or a role given audits.approve
  const mayReview = staff?.role === "admin" || (staff?.role === "maintenance_manager" ? settings.data?.mm_can_review_audits !== false || (can("audits.approve") && access.data?.dynamic === true) : can("audits.approve"));
  const storeName = stores.data?.find((s) => s.store_code === a.store_code)?.name;
  const title = `${lang === "ar" ? a.template_name_ar : a.template_name_en} — ${a.asset_label}`;
  const editable = (a.status === "draft" || a.status === "returned") && a.performed_by === staff?.id;
  const head = (
    <>
      <AuditHead asset={{ id: a.asset_id, store_code: a.store_code, type_code: a.type_code }} storeName={storeName} />
      <div className="card glass" style={{ padding: 12, marginBottom: 12, display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }} data-testid="audit-head">
        <span className="code num">{a.audit_code}</span><AuditStatusPill s={a.status} /><AuditResultPill r={a.result} />
        <span className="code">{t("performedBy")}: {a.performer_name}</span>
        <span className="code">{t("startedAt")}: {when(a.started_at)}</span>
        {a.submitted_at && <span className="code">{t("submittedAt")}: {when(a.submitted_at)}</span>}
        {a.fault_id && <Link className="btn" style={{ minHeight: 32, padding: "2px 10px" }} to={`/faults/${a.fault_id}`}><Icon name="wrench" size={14} />{t("linkedFault")}</Link>}
        {a.related_fault_id && <Link className="btn" style={{ minHeight: 32, padding: "2px 10px" }} to={`/faults/${a.related_fault_id}`}>{t("relatedFault")}</Link>}
      </div>
    </>
  );
  return (
    <Shell title={title}>
      {head}
      {editable ? <AuditEditor key={a.id} name={title} items={a.items} asset={{ id: a.asset_id, store_code: a.store_code }} audit={a} /> : <AuditView a={a} />}
      {mayReview && a.status === "submitted" && (a.performed_by !== staff?.id || settings.data?.audit_self_review === true) && <ReviewBox a={a} />}
      <section className="card glass" style={{ padding: 16, marginTop: 12 }}>
        <h3 style={{ marginTop: 0 }}>{t("auditHistory")}</h3>
        <ol className="tl" data-testid="audit-events">
          {events.map((e) => (
            <li key={e.id} className={e.action === "returned" || e.action === "fault_opened" ? "t-open" : "t-resolved"}>
              <b>{t(`ev_${e.action}` as TKey)}</b> · <span className="code">{when(e.at)} · {e.actor_name} ({t(`role_${e.actor_role}` as TKey)})</span>
              {e.note && <div style={{ whiteSpace: "pre-wrap" }}>{e.note}</div>}
            </li>
          ))}
        </ol>
      </section>
    </Shell>
  );
}

function AuditView({ a }: { a: ChecklistAudit }) {
  const { t, lang } = useI18n();
  return (
    <div className="grid" style={{ maxWidth: 720 }} data-testid="audit-view">
      {/* sent again and waiting: the old reason is in the history below */}
      {a.review_note && a.status !== "submitted" && <div className={`banner ${a.status === "returned" ? "bad" : "ok"}`} style={{ margin: 0 }}><b>{t("reviewNote")}:</b> {a.review_note} <span className="code">— {a.reviewer_name}</span></div>}
      {a.items.map((it, i) => {
        const ans = a.answers.find((x) => x.item_id === it.id);
        const v = ans?.value ?? null;
        const shown = v == null ? "—" : it.answer === "pass_fail" ? t(`ans_${v}` as TKey) : `${v}${it.unit && it.answer === "number" ? ` ${it.unit}` : ""}`;
        return (
          <section key={it.id} className="card glass" style={{ padding: 12, display: "grid", gap: 6 }}>
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <b>{i + 1}. {lang === "ar" ? it.label_ar : it.label_en}</b>
              <span className={`pill ${ans?.fail ? "p-bad" : v ? "p-ok" : "p-none"}`} style={{ marginInlineStart: "auto" }}>{shown}</span>
            </div>
            {ans?.note && <div style={{ whiteSpace: "pre-wrap" }}>{ans.note}</div>}
            {ans?.photos?.length ? <PhotoStrip paths={ans.photos} label={lang === "ar" ? it.label_ar : it.label_en} /> : null}
          </section>
        );
      })}
      {a.notes && <section className="card glass" style={{ padding: 12, whiteSpace: "pre-wrap" }}><b>{t("notes")}:</b> {a.notes}</section>}
    </div>
  );
}

function ReviewBox({ a }: { a: ChecklistAudit }) {
  const { t, lang } = useI18n(); const toast = useToast(); const toastErr = useErrorToast(); const { review } = useAuditMutations(); const { ask, node } = useConfirm();
  const [note, setNote] = useState(""); const [tried, setTried] = useState(false);   // tried = tried to return without a reason
  async function go(decision: "approve" | "return") {
    if (decision === "return" && !note.trim()) { setTried(true); return; }
    if (decision === "approve" && !(await ask(`${t("approve")} ${a.audit_code}${qm(lang)}`))) return;
    try { await review.mutateAsync({ id: a.id, decision, note: note.trim() || null }); toast(t("reviewDone"), "ok"); } catch (x) { toastErr(x); }
  }
  return (
    <section className="card glass" style={{ padding: 14, marginTop: 12, display: "grid", gap: 10, maxWidth: 720 }} data-testid="review-box">
      <h3 style={{ margin: 0 }}>{t("pendingReview")}</h3>
      <Field label={t("au_reviewNote")} error={tried && !note.trim() ? t("required") : undefined}>
        <textarea className="input" maxLength={2000} value={note} onChange={(x) => setNote(x.target.value)} data-testid="review-note" />
      </Field>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        <button className="btn pri" disabled={review.isPending} onClick={() => go("approve")} data-testid="review-approve"><Icon name="check" size={16} />{t("approve")}</button>
        <button className="btn danger" disabled={review.isPending} onClick={() => go("return")} data-testid="review-return">{t("returnForFix")}</button>
      </div>
      {node}
    </section>
  );
}