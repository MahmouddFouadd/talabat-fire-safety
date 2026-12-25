import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { z } from "zod";
import { Shell } from "../../components/Shell";
import { FilterBox } from "../../components/FilterBar";
import { Empty, ErrorBox, Field, Loaded, Loading, Modal, StatusPill, useConfirm, useErrorToast, useToast } from "../../components/ui";
import { rpc, useInvalidate, useSaveStore, useStaff, useStoreEquipment, useStoreStatus, useStores, useZones, logEvent } from "../../lib/api";
import { useI18n, type TKey } from "../../lib/i18n";
import { toCsv, download } from "../../lib/csv";
import { errorCode } from "../../lib/errors";
import { Icon } from "../../components/icons";
import type { Store, StoreStatus } from "../../lib/types";
import { BUILT, badQty, changesOf, readQty, rebase, savedQty, setQty, type QtyEdits } from "../../lib/quantities";
import { fill } from "../../lib/fill";
import { StoreActiveDialog } from "./MaintenanceSettings";

const schema = z.object({
  store_code: z.string().trim().regex(/^[A-Za-z0-9_-]{1,30}$/),
  name: z.string().trim().min(1).max(120),
  zone_id: z.string().uuid().nullable(),
  assigned_tech_id: z.string().uuid().nullable(),
  notes: z.string().max(500).nullable(),
});

export default function Stores() {
  const { t, nf, df, lang } = useI18n();
  const [sp, setSp] = useSearchParams();
  const status = useStoreStatus(); const stores = useStores(); const zones = useZones(); const staff = useStaff(); const eq = useStoreEquipment();
  const [edit, setEdit] = useState<Store | "new" | null>(null);
  const { node } = useConfirm();
  const q = sp.get("q") ?? ""; const zf = sp.get("zone") ?? ""; const sf = sp.get("status") ?? ""; const tf = sp.get("tech") ?? ""; const flagged = sp.get("flagged") === "1"; const showInactive = sp.get("inactive") === "1";
  const setParam = (k: string, v: string) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); setSp(n, { replace: true }); };

  // "no technician" only when the branch really has none; a list that did not load is not "none"
  const tech = (id: string | null) => staff.data?.find((s) => s.id === id);
  const techName = (id: string | null) => (id ? tech(id)?.full_name ?? "—" : t("unassigned"));
  const zoneName = (id: string | null) => { if (!id) return t("noZone"); const z = zones.data?.find((x) => x.id === id); return z ? (lang === "ar" ? z.name_ar : z.name_en) : "—"; };

  const rows = useMemo(() => (status.data ?? []).filter((s) =>
    (showInactive || s.active) && (!zf || (zf === "none" ? !s.zone_id : s.zone_id === zf)) && (!flagged || s.flagged) && (!tf || (tf === "none" ? !s.assigned_tech_id : s.assigned_tech_id === tf)) &&
    (!sf || s.status === sf || (sf === "pending" && s.status === "never") || (sf === "done" && (s.status === "ok" || s.status === "issues"))) &&
    (!q || `${s.name} ${s.store_code}`.toLowerCase().includes(q.toLowerCase()))), [status.data, q, zf, sf, tf, flagged, showInactive]);

  // switching a branch on or off shows what it affects and asks for a reason (admin_set_store_active, audit-logged)
  const [activeFor, setActiveFor] = useState<Store | null>(null);
  async function toggleActive(s: Store) {
    setActiveFor(s);
  }

  const toastErr = useErrorToast();
  async function exportCsv() {
    try { await logEvent("export_csv", { table: "stores", rows: rows.length }); } catch (e) { return toastErr(e); }   // no export without a trace
    download("stores.csv", toCsv([[t("code"), t("name"), t("zone"), t("tech"), t("status"), t("lastInspection"), t("openIssues")],
      ...rows.map((s) => [s.store_code, s.name, zoneName(s.zone_id), techName(s.assigned_tech_id), t(`st_${s.status}` as TKey), s.last_date ?? "", s.open_issues])]));
  }

  const loading = status.isLoading || stores.isLoading || zones.isLoading || staff.isLoading;
  return (
    <Shell title={`${t("stores")} (${nf(rows.length)})`} actions={<><button className="btn" onClick={exportCsv}><Icon name="download" size={16} />{t("export")}</button><button className="btn pri" onClick={() => setEdit("new")}><Icon name="plus" size={16} />{t("addStore")}</button></>}>
      <div className="filters">
        <input className="input" placeholder={t("search")} value={q} onChange={(e) => setParam("q", e.target.value)} aria-label={t("search")} />
        <FilterBox count={[zf, sf, tf, flagged, showInactive].filter(Boolean).length} onClear={() => { const n = new URLSearchParams(sp); ["zone", "status", "tech", "flagged", "inactive"].forEach((k) => n.delete(k)); setSp(n, { replace: true }); }} testId="stores-filter">
        <select className="input" value={zf} onChange={(e) => setParam("zone", e.target.value)} aria-label={t("zone")}>
          <option value="">{t("allZones")}</option>{zones.data?.map((z) => <option key={z.id} value={z.id}>{lang === "ar" ? z.name_ar : z.name_en}</option>)}
          <option value="none">{t("noZone")}</option>
        </select>
        <select className="input" value={sf} onChange={(e) => setParam("status", e.target.value)} aria-label={t("status")}>
          <option value="">{t("all")}</option><option value="done">{t("sh_done")}</option>{(["ok", "issues", "pending", "overdue", "never"] as StoreStatus[]).map((k) => <option key={k} value={k}>{t(`st_${k}` as TKey)}</option>)}
        </select>
        <select className="input" value={tf} onChange={(e) => setParam("tech", e.target.value)} aria-label={t("tech")} data-testid="stores-tech-filter">
          <option value="">{t("org_allTechs")}</option>
          {staff.data?.filter((s) => s.id === tf || status.data?.some((x) => x.assigned_tech_id === s.id)).map((s) => <option key={s.id} value={s.id}>{s.full_name}{s.active ? "" : ` (${t("inactive")})`}</option>)}
          <option value="none">{t("unassigned")}</option>
        </select>
        <label className="check"><input type="checkbox" checked={flagged} onChange={(e) => setParam("flagged", e.target.checked ? "1" : "")} />{t("flaggedOnly")}</label>
        <label className="check"><input type="checkbox" checked={showInactive} onChange={(e) => setParam("inactive", e.target.checked ? "1" : "")} />{t("org_showInactive")}</label>
        </FilterBox>
      </div>
      {loading ? <Loading /> : status.error ? <ErrorBox error={status.error} onRetry={() => status.refetch()} /> : rows.length === 0 ? <Empty /> : (
        <div className="card glass" style={{ padding: "6px 16px" }}>
          <div className="tw">
            <table className="t cards fit act-end">
              <thead><tr><th>{t("store")}</th><th>{t("zone")}</th><th>{t("tech")}</th><th>{t("lastInspection")}</th><th>{t("openIssues")}</th><th>{t("status")}</th><th /></tr></thead>
              <tbody>
                {rows.map((s) => {
                  const full = stores.data?.find((x) => x.store_code === s.store_code);
                  return (
                    <tr key={s.store_code} className="click" onClick={() => full && setEdit(full)}>
                      <td><b>{s.name}</b> {s.flagged && <span className="pill p-warn">{t("flagged")}</span>} {!s.active && <span className="pill p-none">{t("inactive")}</span>}
                        <div className="code num">{s.store_code}{!s.has_base && <span style={{ color: "var(--alarm)" }}> · {t("noBase")}</span>}
                          {" · "}{full && <><button type="button" className="linklike" onClick={(e) => { e.stopPropagation(); setEdit(full); }} aria-label={`${t("edit")} ${s.name}`} data-testid={`store-edit-${s.store_code}`}>{t("edit")}</button>{" · "}</>}<Link to={`/admin/branch/${s.store_code}`} onClick={(e) => e.stopPropagation()} data-testid={`branch-link-${s.store_code}`}>{t("details")}</Link></div></td>
                      <td data-l={t("zone")}>{zoneName(s.zone_id)}</td>
                      <td data-l={t("tech")}>{techName(s.assigned_tech_id)} {tech(s.assigned_tech_id)?.active === false && <span className="pill p-warn">{t("inactive")}</span>}</td>
                      <td className="num" data-l={t("lastInspection")}>{df(s.last_date)}</td>
                      <td className="num" data-l={t("openIssues")}>{s.open_issues ? nf(s.open_issues) : "—"}</td>
                      <td className="st"><StatusPill s={s.status} /></td>
                      <td className="acts" onClick={(e) => e.stopPropagation()}>{full && <button className="btn" onClick={() => toggleActive(full)}>{t(full.active ? "deactivate" : "activate")}</button>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {edit && <StoreForm store={edit === "new" ? null : edit} eq={eq} onClose={() => setEdit(null)} />}
      {node}
      {activeFor && <StoreActiveDialog store={activeFor} active={!activeFor.active} onClose={() => setActiveFor(null)} />}
    </Shell>
  );
}

function StoreForm({ store, eq, onClose }: { store: Store | null; eq: ReturnType<typeof useStoreEquipment>; onClose: () => void }) {
    const { t, nf, lang } = useI18n();
    const inv = useInvalidate(); const [delStep, setDelStep] = useState<null | { inspections: number; issues: number }>(null); const [typed, setTyped] = useState("");
    async function del(force: boolean) {
      if (!store) return;
      try {
        const r = await rpc<{ needs_force?: boolean; inspections?: number; issues?: number }>("admin_delete_store", { p_code: store.store_code, p_force: force });
        if (r?.needs_force) { setDelStep({ inspections: r.inspections ?? 0, issues: r.issues ?? 0 }); return; }
        await inv("stores", "store-status", "store-equipment", "store-items", "dashboard", "issues", "inspections"); toast(t("deleted"), "ok"); onClose();
      } catch (e) { toastErr(e); }
    }
    const status = useStoreStatus(); const zones = useZones(); const staff = useStaff();
    const save = useSaveStore(); const toastErr = useErrorToast(); const toast = useToast(); const confirmBox = useConfirm();
    const [f, setF] = useState({ store_code: store?.store_code ?? "", name: store?.name ?? "", zone_id: store?.zone_id ?? "", assigned_tech_id: store?.assigned_tech_id ?? "", notes: store?.notes ?? "", flagged: store?.flagged ?? false });
    // quantities: only what is typed here is sent. While they have not loaded the boxes are not shown and nothing about them is saved.
    const base = store ? eq.data?.find((e) => e.store_code === store.store_code) : undefined;
    const saved = savedQty(base ? [base] : [], []); const KEY = "_";
    const [edits, setEdits] = useState<QtyEdits>({}); const [addBase, setAddBase] = useState(false); const [moved, setMoved] = useState<ReturnType<typeof rebase>["moved"]>([]);
    const showQty = !store || !!base || addBase; const row = edits[KEY] ?? {};
    const qtyVal = (k: string) => row[k]?.to ?? saved(store?.store_code ?? "", k) ?? 0;
    const [errs, setErrs] = useState<Record<string, string>>({});
    const techs = (staff.data ?? []).filter((s) => s.active && s.role === "technician");
    // the technician saved on the branch stays visible when they are inactive or got another role: saving keeps them
    const kept = store?.assigned_tech_id && !techs.some((s) => s.id === store.assigned_tech_id) ? store.assigned_tech_id : null;
    const keptStaff = staff.data?.find((s) => s.id === kept);
    const keptLabel = keptStaff ? `${keptStaff.full_name} (${t(keptStaff.active ? `role_${keptStaff.role}` as TKey : "inactive")})` : "—";

    async function submit() {
      const parsed = schema.safeParse({ ...f, zone_id: f.zone_id || null, assigned_tech_id: f.assigned_tech_id || null, notes: f.notes || null });
      const e: Record<string, string> = {};
      if (!parsed.success) parsed.error.issues.forEach((i) => (e[String(i.path[0])] = t(i.path[0] === "store_code" && f.store_code.trim() ? "codeFormat" : "required")));
      if (!store && status.data?.some((s) => s.store_code.toLowerCase() === f.store_code.trim().toLowerCase())) e.store_code = "23505";
      if (showQty) BUILT.forEach(([k]) => { if (badQty(qtyVal(k))) e[k] = "0–9999"; });
      setErrs(e);
      if (Object.keys(e).length || !parsed.success) return;
      const code = parsed.data.store_code;
      // a first registration states all four quantities; after that only the changed ones
      const changes = !showQty ? [] : store && base ? changesOf(edits).map((c) => ({ ...c, store_code: code }))
        : BUILT.map(([k]) => ({ store_code: code, type_code: k as string, from: null, to: qtyVal(k) }));
      const zeroed = changes.filter((c) => c.to === 0 && (c.from ?? 0) > 0);
      if (zeroed.length && !(await confirmBox.ask(`${t("qtyZeroConfirm")} ${zeroed.map((c) => `${t(`eq_${c.type_code}` as TKey)} (${nf(c.from ?? 0)})`).join("، ")}`, true))) return;
      save.mutate({ isNew: !store, store: { ...parsed.data, flagged: f.flagged }, changes }, {
        onSuccess: () => { toast(t("saved"), "ok"); onClose(); },
        // someone else changed a quantity: keep what was typed, on top of the numbers saved now, and show both
        onError: async (err) => {
          toastErr(err);
          if (errorCode(err) !== "QTY_CHANGED") return;
          const r = await eq.refetch(); if (!r.isSuccess) return;
          const now = savedQty(r.data, []); const on = (e: QtyEdits) => rebase(e, (_s, k) => now(code, k));
          setMoved(on(edits).moved); setEdits((cur) => on(cur).edits);   // "cur": also what was typed while the numbers were loading
        },
      });
    }
    return (
      <Modal title={store ? `${t("editStore")} — ${store.store_code}` : t("addStore")} onClose={onClose} wide
        footer={<>
          {store && <button className="btn danger" style={{ marginInlineEnd: "auto" }} onClick={async () => { if (await confirmBox.ask(fill(t("org_deleteStore"), { name: store.name, code: store.store_code }), true)) del(false); }}>{t("delete")}</button>}
          <button className="btn" onClick={onClose}>{t("cancel")}</button><button className="btn pri" disabled={save.isPending} onClick={submit}>{t("save")}</button></>}>
        {confirmBox.node}
        <fieldset className="plain" disabled={save.isPending}>
        {delStep && store && (
          <div className="banner bad" style={{ flexDirection: "column", alignItems: "stretch" }}>
            <span>{fill(t("org_deleteForce"), { inspections: nf(delStep.inspections), issues: nf(delStep.issues) })}</span>
            <input className="input" dir="ltr" placeholder={store.store_code} value={typed} onChange={(e) => setTyped(e.target.value)} aria-label={t("typeToConfirm")} />
            <button className="btn danger" disabled={typed.trim() !== store.store_code} onClick={() => del(true)}>{t("delete")}</button>
          </div>
        )}
        <div className="grid g2">
          <Field label={t("storeCode")} hint={t("storeCodeHint")} error={errs.store_code === "23505" ? t("codeTaken") : errs.store_code}>
            <input className="input" dir="ltr" value={f.store_code} disabled={!!store} onChange={(e) => setF({ ...f, store_code: e.target.value.toUpperCase() })} />
          </Field>
          <Field label={t("storeName")} error={errs.name}><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label={t("zone")} error={errs.zone_id}>
            <select className="input" value={f.zone_id} onChange={(e) => setF({ ...f, zone_id: e.target.value })}>
              <option value="">{t("noZone")}</option>{zones.data?.filter((z) => z.active || z.id === f.zone_id).map((z) => <option key={z.id} value={z.id}>{lang === "ar" ? z.name_ar : z.name_en}</option>)}
            </select>
          </Field>
          <Field label={t("assignedTech")}>
            <select className="input" data-testid="store-tech" value={f.assigned_tech_id} onChange={(e) => setF({ ...f, assigned_tech_id: e.target.value })}>
              <option value="">{t("unassigned")}</option>{kept && <option value={kept}>{keptLabel}</option>}{techs.map((s) => <option key={s.id} value={s.id}>{s.full_name}</option>)}
            </select>
          </Field>
        </div>
        <div style={{ marginTop: 14 }}><Field label={t("notes")}><textarea className="input" maxLength={500} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field></div>
        <label className="check"><input type="checkbox" checked={f.flagged} onChange={(e) => setF({ ...f, flagged: e.target.checked })} />{t("flagged")}</label>
        <h4 style={{ margin: "14px 0 8px" }}>{t("baseQty")}</h4>
        {moved.length > 0 && <div className="banner warn" role="alert" data-testid="qty-moved"><span>{t("qtyMoved")} {moved.map((m) => `${t(`eq_${m.type_code}` as TKey)}: ${nf(m.was ?? 0)} ← ${nf(m.from ?? 0)}`).join("، ")}</span></div>}
        <Loaded of={store ? [eq] : []}>{() => <>
          {store && !base && <label className="check"><input type="checkbox" checked={addBase} onChange={(e) => setAddBase(e.target.checked)} />{t("noBase")} — {t("add")}</label>}
          {showQty && (
            <div className="grid g4">
              {BUILT.map(([k]) => (
                <Field key={k} label={t(`eq_${k}` as TKey)} error={errs[k]}>
                  <input className="input num" type="number" inputMode="numeric" min={0} max={9999} value={Number.isNaN(qtyVal(k)) ? "" : qtyVal(k)}
                    onChange={(e) => setEdits(setQty(edits, () => saved(store?.store_code ?? "", k), KEY, k, readQty(e.target.value)))} />
                </Field>
              ))}
            </div>
          )}
        </>}</Loaded>
        </fieldset>
      </Modal>
    );
  }
