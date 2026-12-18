import { useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { unitDepts, useDepartments, useScope } from "../../lib/filters";
import { Shell } from "../../components/Shell";
import { Field, Modal, useConfirm, useErrorToast, useToast } from "../../components/ui";
import { Icon } from "../../components/icons";
import { QuickEquipmentSearch } from "../../components/QuickEquipmentSearch";
import { useDashboard, useStoreStatus, useZones } from "../../lib/api";
import { useWeekly } from "../../lib/maint";
import { cleanLayout, useDashViewMutations, useDashViews, useMaintDashboard, type DashView, type Size, type Slot } from "../../lib/dashboard";
import { useI18n, type TKey } from "../../lib/i18n";
import { addDays } from "../../lib/week";
import { DEFAULT_LAYOUT, GROUPS, WIDGETS, sectionLayout, type Ctx, type Section } from "./dashboard/widgets";

const KNOWN = new Set(Object.keys(WIDGETS));
const SIZES: Size[] = ["s", "m", "l"];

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
  const scope = useScope(sections);
  const section = scope.dept as Section | null;
  const deptName = (c: string) => { const d = depts.data?.find((x) => x.code === c); return d ? (lang === "ar" ? d.name_ar : d.name_en) : t(`tab_${c}` as TKey); };
  const deptIcon = (c: string) => (c === "fire" ? "flame" : units.find((d) => d.code === c)?.icon ?? "wrench");
  const fire = useDashboard(zoneId); const maint = useMaintDashboard(zoneId, true, section && section !== "fire" ? section : null); const stores = useStoreStatus(); const weekly = useWeekly(null);
  const views = useDashViews(); const mut = useDashViewMutations();
  const toast = useToast(); const toastErr = useErrorToast(); const { ask, node: confirmNode } = useConfirm();

  const view: DashView | null = useMemo(() => {
    const l = views.data ?? [];
    return l.find((v) => v.id === sp.get("view")) ?? l.find((v) => v.is_default) ?? l[0] ?? null;
  }, [views.data, sp]);
  const saved: Slot[] = useMemo(() => (view ? cleanLayout(view.layout, KNOWN) : DEFAULT_LAYOUT), [view]);

  const [draft, setDraft] = useState<Slot[] | null>(null);     // non-null = edit mode
  const [preview, setPreview] = useState(false);
  const [naming, setNaming] = useState<null | "new" | "rename">(null);
  const editing = draft !== null && !preview;
  const layout = draft ?? saved;
  const dirty = draft !== null && JSON.stringify(draft) !== JSON.stringify(saved);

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

  async function save(asNew: string | null) {
    if (!draft) return;
    try {
      const id = await mut.save.mutateAsync({ id: asNew !== null ? null : view?.id ?? null, name: asNew ?? view?.name ?? t("mainView"), layout: draft, makeDefault: asNew === null && !view });
      setDraft(null); setPreview(false); setNaming(null);
      if (asNew !== null) setParam("view", id);
      toast(t("viewSaved"), "ok");
    } catch (e) { toastErr(e); }
  }
  async function cancel() {
    if (dirty && !(await ask(t("discardChanges")))) return;
    setDraft(null); setPreview(false);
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
      {!draft && <button className="btn" onClick={() => setDraft(saved.map((s) => ({ ...s })))} data-testid="dash-edit"><Icon name="settings" size={16} />{t("customize")}</button>}
    </div>
  );

  const fw = fire.data;
  return (
    <Shell title={t("dashboard")} actions={toolbar}>
      {confirmNode}
      {!draft && <QuickEquipmentSearch />}
      {!draft && (
        <div className="segpills dash-sections" role="tablist" aria-label={t("dashSection")} style={{ marginBottom: 12 }} data-testid="dash-sections">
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
            <button className="btn" onClick={() => setNaming("new")} data-testid="dash-save-new">{t("saveAsNew")}</button>
            <button className="btn pri" disabled={mut.save.isPending} onClick={() => save(null)} data-testid="dash-save">{t("save")}</button>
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
      {shown.every((s) => s.hidden) && !editing && <p className="muted">{t("noWidgets")} <button className="linklike" onClick={() => setDraft(saved.map((s) => ({ ...s })))}>{t("customize")}</button></p>}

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
