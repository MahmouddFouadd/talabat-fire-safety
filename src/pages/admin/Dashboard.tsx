import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { unitDepts, useDepartments, useScope } from "../../lib/filters";
import { Shell } from "../../components/Shell";
import { ErrorBox, Field, Modal, useConfirm, useErrorToast, useToast } from "../../components/ui";
import { Icon } from "../../components/icons";
import { QuickEquipmentSearch } from "../../components/QuickEquipmentSearch";
import { useDashboard, useStoreStatus, useZones } from "../../lib/api";
import { useCaptureWeeks, useWeekly } from "../../lib/maint";
import { useAuth } from "../../lib/auth";
import { cleanLayout, useDashViewMutations, useDashViews, useMaintDashboard, type DashView, type Size, type Slot } from "../../lib/dashboard";
import { useI18n, type TKey } from "../../lib/i18n";
import { addDays } from "../../lib/week";
import { DEFAULT_LAYOUT, GROUPS, WIDGETS, sectionLayout, type Ctx, type Section } from "./dashboard/widgets";

const KNOWN = new Set(Object.keys(WIDGETS));
const SIZES: Size[] = ["s", "m", "l"];
let weeksCaptured = false;

type Draft = { view: string | null; layout: Slot[] };
const draftKey = (staff: string | undefined) => `fs-dash-draft-${staff}`;
function readDraft(staff: string | undefined): Draft | null {
  try {
    const d = JSON.parse(sessionStorage.getItem(draftKey(staff)) ?? "null") as Draft | null;
    return d && Array.isArray(d.layout) ? { view: d.view, layout: cleanLayout(d.layout, KNOWN) } : null;
  } catch { return null; }
}
function keepDraft(staff: string | undefined, d: Draft | null) {
  try { if (d) sessionStorage.setItem(draftKey(staff), JSON.stringify(d)); else sessionStorage.removeItem(draftKey(staff)); } catch { /* storage blocked: the draft lives on this screen only */ }
}

/** Admin dashboard built from widgets. Views (which widgets, order, size, hidden) are saved per user in the database,
    so they follow the user to every device. Changing a view never changes operational data.
    URL: ?zone=<id> (filter, kept by every drill-down link) & view=<id> & section=fire|refrigeration|ac (only that section's widgets). */
export default function Dashboard() {
  const { t, df, lang } = useI18n();
  const [sp, setSp] = useSearchParams();
  const zones = useZones();
  const zoneId = sp.get("zone");
  const zone = zones.data?.find((z) => z.id === zoneId) ?? null;
  const depts = useDepartments();
  // sections: fire safety + every equipment department (before migration 34 only refrigeration / AC, which the database accepts then)
  const units = unitDepts(depts.data).filter((d) => d.configurable !== false || d.code === "refrigeration" || d.code === "ac");
  const sections: Section[] = ["fire", ...units.map((d) => d.code)];
  const scope = useScope(depts.isLoading ? undefined : sections);
  const section = scope.dept as Section | null;
  const deptName = (c: string) => { const d = depts.data?.find((x) => x.code === c); return d ? (lang === "ar" ? d.name_ar : d.name_en) : t(`tab_${c}` as TKey); };
  const deptIcon = (c: string) => (c === "fire" ? "flame" : units.find((d) => d.code === c)?.icon ?? "wrench");
  const { staff } = useAuth();
  // non-null = edit mode. Kept for this tab until saved or cancelled: opening another screen, "back" or a refresh must not lose it
  const [edit, setEdit] = useState<Draft | null>(() => readDraft(staff?.id));
  const draft = edit?.layout ?? null;
  const fire = useDashboard(zoneId); const maint = useMaintDashboard(zoneId, true, !draft && section && section !== "fire" ? section : null); const stores = useStoreStatus(); const weekly = useWeekly(null);
  // finished weeks are archived when the admin opens the app, once per app start (Weekly does it on every visit)
  const capture = useCaptureWeeks();
  useEffect(() => { if (!weeksCaptured) { weeksCaptured = true; capture.mutate(undefined, { onError: () => { weeksCaptured = false; } }); } }, []);
  const views = useDashViews(); const mut = useDashViewMutations();
  const toast = useToast(); const toastErr = useErrorToast(); const { ask, node: confirmNode } = useConfirm();

  const view: DashView | null = useMemo(() => {
    const l = views.data ?? [];
    if (edit) return l.find((v) => v.id === edit.view) ?? null;      // a draft belongs to the view it was started from
    return l.find((v) => v.id === sp.get("view")) ?? l.find((v) => v.is_default) ?? l[0] ?? null;
  }, [views.data, sp, edit]);
  const saved: Slot[] = useMemo(() => (view ? cleanLayout(view.layout, KNOWN) : DEFAULT_LAYOUT), [view]);

  const setDraft = (d: Slot[] | null | ((x: Slot[] | null) => Slot[])) => setEdit((e) => {
    const layout = typeof d === "function" ? d(e?.layout ?? null) : d;
    return layout && { view: e ? e.view : view?.id ?? null, layout };
  });
  const [preview, setPreview] = useState(false);
  const [naming, setNaming] = useState<null | "new" | "rename">(null);
  const editing = draft !== null && !preview;
  const layout = draft ?? saved;
  const dirty = draft !== null && JSON.stringify(draft) !== JSON.stringify(saved);
  // without the saved views, "save" would create a second default view: no customizing until they have loaded
  const canEdit = views.data !== undefined;
  const gone = !!edit?.view && canEdit && !views.data!.some((v) => v.id === edit.view);   // its view was deleted meanwhile
  useEffect(() => { if (gone) setEdit(null); }, [gone]);
  useEffect(() => { keepDraft(staff?.id, dirty ? edit : null); }, [staff?.id, dirty, edit]);
  useEffect(() => {
    if (!dirty) return;
    const stay = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", stay);
    return () => window.removeEventListener("beforeunload", stay);
  }, [dirty]);

  const setParam = (k: string, v: string | null) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); setSp(n, { replace: true }); };
  const ctx: Ctx = { zone, fire, maint, stores, zones: zones.data ?? [], weekly, disc: draft ? null : section, units };
  // a section shows only its own widgets; customizing always works on the whole view
  const shown = section && !draft ? sectionLayout(layout, section) : layout;

  // ── edit operations (all on the draft; nothing is stored until Save) ──
  const upd = (f: (l: Slot[]) => Slot[]) => setDraft((d) => f([...(d ?? saved)]));
  const move = (i: number, to: number) => upd((l) => { if (to < 0 || to >= l.length) return l; const [x] = l.splice(i, 1); l.splice(to, 0, x); return l; });
  const patch = (i: number, p: Partial<Slot>) => upd((l) => { l[i] = { ...l[i], ...p }; return l; });
  const remove = (i: number) => upd((l) => { l.splice(i, 1); return l; });
  const add = (w: string) => upd((l) => [...l, { w, size: WIDGETS[w].size, hidden: false }]);
  const missing = Object.keys(WIDGETS).filter((w) => !layout.some((s) => s.w === w));

  function leaveEdit() {
    // a restored draft may be of another view than the one the address picks: stay on it
    if (edit?.view && view && !view.is_default && sp.get("view") !== view.id) setParam("view", view.id);
    setDraft(null); setPreview(false);
  }
  async function save(asNew: string | null) {
    if (!draft) return;
    try {
      const id = await mut.save.mutateAsync({ id: asNew !== null ? null : view?.id ?? null, name: asNew ?? view?.name ?? t("mainView"), layout: draft, makeDefault: asNew === null && !view });
      leaveEdit(); setNaming(null);
      if (asNew !== null) setParam("view", id);
      toast(t("viewSaved"), "ok");
    } catch (e) { toastErr(e); }
  }
  async function cancel() {
    if (dirty && !(await ask(t("discardChanges")))) return;
    leaveEdit();
  }
  async function reset() {
    if (!(await ask(t("resetLayoutQ")))) return;
    setDraft(DEFAULT_LAYOUT.map((s) => ({ ...s })));
  }
  async function deleteView() {
    if (!view || !(await ask(`${t("deleteViewQ")} «${view.name}»`, true))) return;
    try { await mut.remove.mutateAsync(view.id); setDraft(null); setPreview(false); setParam("view", null); toast(t("deleted"), "ok"); } catch (e) { toastErr(e); }
  }
  async function rename(name: string) {
    if (!view) return;
    try { await mut.save.mutateAsync({ id: view.id, name, layout: saved }); setNaming(null); toast(t("viewSaved"), "ok"); } catch (e) { toastErr(e); }
  }

  // ── drag and drop (mouse / touch-capable browsers); arrow buttons do the same from the keyboard ──
  const dragFrom = useRef<number | null>(null);
  const [over, setOver] = useState<number | null>(null);

  const zn = (z: { name_ar: string; name_en: string }) => (lang === "ar" ? z.name_ar : z.name_en);
  const toolbar = (
    <div className="dash-tools no-print">
      <select className="input" value={zoneId ?? ""} onChange={(e) => setParam("zone", e.target.value || null)} aria-label={t("zone")} data-testid="dash-zone">
        <option value="">{t("allZones")}</option>
        {zones.data?.map((z) => <option key={z.id} value={z.id}>{zn(z)}</option>)}
      </select>
      {!draft && (views.data?.length ?? 0) > 0 && (
        <select className="input" value={view?.id ?? ""} onChange={(e) => setParam("view", e.target.value)} aria-label={t("view")} data-testid="dash-view">
          {views.data!.map((v) => <option key={v.id} value={v.id}>{v.name}{v.is_default ? ` (${t("defaultView")})` : ""}</option>)}
        </select>
      )}
      {!draft && <button className="btn" disabled={!canEdit} onClick={() => setDraft(saved.map((s) => ({ ...s })))} data-testid="dash-edit"><Icon name="settings" size={16} />{t("customize")}</button>}
    </div>
  );

  const fw = fire.data;
  return (
    <Shell title={t("dashboard")} actions={toolbar}>
      {confirmNode}
      {views.error && !canEdit && <ErrorBox error={views.error} onRetry={() => views.refetch()} />}
      {!draft && <QuickEquipmentSearch />}
      {!draft && (
        <div className="segpills tabs dash-sections" role="tablist" aria-label={t("dashSection")} style={{ marginBottom: 12 }} data-testid="dash-sections">
          {([null, ...sections] as (Section | null)[]).map((s) => (
            <button key={s ?? "all"} role="tab" aria-selected={section === s} aria-pressed={section === s} onClick={() => scope.set("dept", s)} data-testid={`section-${s ?? "all"}`}>
              <Icon name={s ? deptIcon(s) : "dashboard"} size={16} />{s ? deptName(s) : t("allDepts")}
            </button>
          ))}
        </div>
      )}
      {fw && <p className="muted" style={{ marginTop: -10, marginBottom: 12 }} data-testid="week-range">{t("weekRange")}: {t("weekFrom")} {df(fw.week_start)} — {t("weekTo")} {df(fw.week_end ?? addDays(fw.week_start, 6))}</p>}
      {zone && (
        <nav className="crumbs" aria-label={t("breadcrumb")}>
          <button className="linklike" onClick={() => setParam("zone", null)}>{t("allZones")}</button><span aria-hidden>›</span>
          <Link to={`/admin/zone/${zone.id}`} data-testid="dash-zone-crumb">{zn(zone)}</Link>
        </nav>
      )}

      {draft && (
        <div className="card glass dash-edit no-print" role="region" aria-label={t("customize")} data-testid="dash-editbar">
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <b>{preview ? t("previewing") : t("editingView")}: {view?.name ?? t("mainView")}</b>
            {dirty && <span className="pill p-warn">{t("unsaved")}</span>}
            <span style={{ flex: 1 }} />
            <button className="btn" aria-pressed={preview} onClick={() => setPreview(!preview)} data-testid="dash-preview">{preview ? t("backToEdit") : t("preview")}</button>
            <button className="btn" onClick={reset} data-testid="dash-reset">{t("resetDefault")}</button>
            <button className="btn" onClick={cancel} data-testid="dash-cancel">{t("cancel")}</button>
            <button className="btn" disabled={!canEdit} onClick={() => setNaming("new")} data-testid="dash-save-new">{t("saveAsNew")}</button>
            <button className="btn pri" disabled={mut.save.isPending || !canEdit} onClick={() => save(null)} data-testid="dash-save">{t("save")}</button>
          </div>
          {!preview && missing.length > 0 && (
            <div className="dash-add" data-testid="dash-library">
              <span className="code">{t("addWidget")}:</span>
              {GROUPS.map((g) => missing.filter((w) => WIDGETS[w].group === g).map((w) => (
                <button key={w} className="chip" onClick={() => add(w)} data-testid={`add-${w}`}><Icon name="plus" size={14} />{t(WIDGETS[w].title)}</button>
              )))}
            </div>
          )}
          {!preview && view && (
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button className="btn" onClick={() => setNaming("rename")}>{t("renameView")}</button>
              {!view.is_default && <button className="btn" onClick={() => mut.makeDefault.mutate(view.id, { onError: toastErr, onSuccess: () => toast(t("viewSaved"), "ok") })} data-testid="dash-make-default">{t("makeDefault")}</button>}
              <button className="btn danger" onClick={deleteView} data-testid="dash-delete">{t("deleteView")}</button>
            </div>
          )}
        </div>
      )}

      <div className="dgrid" data-testid="dash-grid" data-disc={section ?? undefined}>
        {shown.map((s, i) => {
          const def = WIDGETS[s.w];
          if (!def || (s.hidden && !editing)) return null;
          return (
            <section key={s.w} className={`card glass widget w-${s.size} ${s.hidden ? "is-hidden" : ""} ${over === i ? "drop" : ""}`} data-testid={`w-${s.w}`} aria-label={t(def.title)}
              draggable={editing} onDragStart={(e) => { dragFrom.current = i; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", s.w); }}
              onDragOver={(e) => { if (editing && dragFrom.current !== null) { e.preventDefault(); setOver(i); } }} onDragLeave={() => setOver(null)}
              onDrop={(e) => { e.preventDefault(); if (dragFrom.current !== null) move(dragFrom.current, i); dragFrom.current = null; setOver(null); }}
              onDragEnd={() => { dragFrom.current = null; setOver(null); }}>
              <h3 className="ttl">{editing && <span className="grip" aria-hidden title={t("dragToMove")}>⠿</span>}<Icon name={def.icon} size={16} /> {t(def.title)}
                {def.disc !== "all" && <i className={`wdisc ${def.disc}`} title={t(def.disc === "fire" ? "sec_fire" : "sec_cold")} aria-label={t(def.disc === "fire" ? "sec_fire" : "sec_cold")} role="img" />}
                {s.hidden && <span className="pill p-none">{t("hiddenW")}</span>}</h3>
              {editing && (
                <div className="wtools" role="toolbar" aria-label={`${t("customize")}: ${t(def.title)}`}>
                  <button className="ib" onClick={() => move(i, i - 1)} disabled={i === 0} aria-label={`${t("moveUp")}: ${t(def.title)}`}>↑</button>
                  <button className="ib" onClick={() => move(i, i + 1)} disabled={i === layout.length - 1} aria-label={`${t("moveDown")}: ${t(def.title)}`}>↓</button>
                  <span className="segmini" role="group" aria-label={t("size")}>
                    {SIZES.map((z) => <button key={z} aria-pressed={s.size === z} onClick={() => patch(i, { size: z })} aria-label={`${t("size")} ${t(`size_${z}` as TKey)}`}>{t(`size_${z}` as TKey)}</button>)}
                  </span>
                  <button className="ib" onClick={() => patch(i, { hidden: !s.hidden })} aria-pressed={s.hidden} aria-label={`${s.hidden ? t("show") : t("hide")}: ${t(def.title)}`}>{s.hidden ? "◌" : "●"}</button>
                  <button className="ib" onClick={() => remove(i)} aria-label={`${t("removeW")}: ${t(def.title)}`} data-testid={`remove-${s.w}`}>×</button>
                </div>
              )}
              <div className={editing ? "wbody inert" : "wbody"}>{def.render(ctx)}</div>
            </section>
          );
        })}
      </div>
      {shown.every((s) => s.hidden) && !editing && <p className="muted">{t("noWidgets")} <button className="linklike" disabled={!canEdit} onClick={() => setDraft(saved.map((s) => ({ ...s })))}>{t("customize")}</button></p>}

      {naming && <NameDialog initial={naming === "rename" ? view?.name ?? "" : ""} title={naming === "rename" ? t("renameView") : t("saveAsNew")} busy={mut.save.isPending}
        onClose={() => setNaming(null)} onSave={(n) => (naming === "rename" ? rename(n) : save(n))} />}
    </Shell>
  );
}

function NameDialog({ initial, title, busy, onClose, onSave }: { initial: string; title: string; busy: boolean; onClose: () => void; onSave: (n: string) => void }) {
  const { t } = useI18n();
  const [name, setName] = useState(initial);
  const ok = name.trim().length >= 1 && name.trim().length <= 60;
  return (
    <Modal title={title} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>{t("cancel")}</button><button className="btn pri" disabled={!ok || busy} onClick={() => onSave(name.trim())} data-testid="view-name-save">{t("save")}</button></>}>
      <Field label={t("viewName")}>
        <input className="input" autoFocus maxLength={60} value={name} onChange={(e) => setName(e.target.value)} data-testid="view-name"
          onKeyDown={(e) => { if (e.key === "Enter" && ok) onSave(name.trim()); }} /></Field>
    </Modal>
  );
}
