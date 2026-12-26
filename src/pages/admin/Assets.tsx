import { useMemo, useState } from "react";
import { TypeName } from "../../components/TypeName";
import { useSearchParams, Link } from "react-router-dom";
import { FilterBar } from "../../components/FilterBar";
import { useScope } from "../../lib/filters";
import { Shell } from "../../components/Shell";
import { Empty, ErrorBox, Field, Loaded, Loading, Modal, useConfirm, useErrorToast, useToast } from "../../components/ui";
import { Icon } from "../../components/icons";
import { useStaff, useStores, useZones } from "../../lib/api";
import { useAssetMutations, useAssets, usePlans, useZoneTechMutations, useZoneTechs } from "../../lib/maint";
import { qm } from "../../lib/fill";
import { useI18n, type TKey } from "../../lib/i18n";
import { zoneRfLimit, type Asset, type AssetCategory } from "../../lib/types";
import { catalogPath, catalogTree, specsOf, unitCode, useCatalog, useTypeName, type CatalogNode } from "../../lib/catalog";
import { useDepartments, type Department } from "../../lib/filters";
import { CatalogEditor } from "./Catalog";
import { useCan } from "../../lib/access";
import { useAuth } from "../../lib/auth";
import { useAssetTransfers } from "../../lib/transfers";

/** Admin: register refrigeration / AC units per branch, and assign technicians to zones. */
export default function Assets() {
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  // tabs by permission: the main admin sees all; others what Settings → Users & access gave them (the database checks again)
  const can = useCan(); const { staff } = useAuth(); const admin = staff?.role === "admin";
  const allowed = {
    equipment: admin || can("equipment.register") || can("equipment.edit") || can("equipment.activate"),
    techs: admin, catalog: admin || can("equipment.catalog"), plans: admin,
  };
  const asked = (["equipment", "techs", "plans", "catalog"] as const).find((x) => x === (params.get("tab") ?? "equipment"));
  const tab = asked && allowed[asked] ? asked : (["equipment", "catalog", "techs", "plans"] as const).find((x) => allowed[x]) ?? "equipment";
  // switching tabs keeps the branch / department / zone filters of the register
  const setTab = (next: "equipment" | "techs" | "catalog" | "plans") => { const n = new URLSearchParams(params); if (next === "equipment") n.delete("tab"); else n.set("tab", next); setParams(n); };
  return (
    <Shell title={t("maintEquipment")}>
      <div className="segpills tabs" role="tablist" style={{ marginBottom: 12 }}>
        {allowed.equipment && <button role="tab" aria-selected={tab === "equipment"} aria-pressed={tab === "equipment"} onClick={() => setTab("equipment")}><Icon name="fridge" size={18} />{t("maintEquipment")}</button>}
        {allowed.techs && <button role="tab" aria-selected={tab === "techs"} aria-pressed={tab === "techs"} onClick={() => setTab("techs")}><Icon name="staff" size={18} />{t("zoneTechs")}</button>}
        {allowed.catalog && <button role="tab" aria-selected={tab === "catalog"} aria-pressed={tab === "catalog"} onClick={() => setTab("catalog")} data-testid="tab-catalog"><Icon name="settings" size={18} />{t("cat_tab")}</button>}
        {allowed.plans && <button role="tab" aria-selected={tab === "plans"} aria-pressed={tab === "plans"} onClick={() => setTab("plans")}><Icon name="timeline" size={18} />{t("plans")}</button>}
      </div>
      {tab === "equipment" ? <Registry /> : tab === "techs" ? <ZoneTechs /> : tab === "catalog" ? <CatalogEditor /> : <Plans />}
    </Shell>
  );
}

function Registry() {
  const can = useCan(); const { staff: me } = useAuth(); const canRegister = me?.role === "admin" || can("equipment.register");
  const { t, nf } = useI18n();
  const [params, setParams] = useSearchParams();
  const stores = useStores(); const store = params.get("store") ?? "";
  const assets = useAssets(store || null); const all = useAssets(null);
  const m = useAssetMutations();
  const [open, setOpen] = useState<Asset | null>(null);
  const [reg, setReg] = useState<{ ty: CatalogNode; number: number; choose: boolean } | null>(null);
  // the branch search lives in the URL together with the department and the zone
  const q = params.get("q") ?? "";
  const setQ = (v: string) => { const n = new URLSearchParams(params); if (v) n.set("q", v); else n.delete("q"); setParams(n, { replace: true }); };
  const byKey = useMemo(() => new Map((assets.data ?? []).map((a) => [`${a.type_code}-${a.number}`, a])), [assets.data]);
  const cat = useCatalog(); const depts = useDepartments(); const { lang } = useI18n();
  const unitDepts = (depts.data ?? []).filter((d) => d.active && d.source === "assets");
  const scope = useScope(depts.isLoading ? undefined : unitDepts.map((d) => d.code));
  // every active department with units, its active types (and switched-off ones that still have units here), in catalog order
  const groups = unitDepts.filter((d) => !scope.dept || d.code === scope.dept).map((d) => ({
    dept: d,
    types: catalogTree(cat.data ?? [], d.code).map((x) => x.node)
      .filter((n) => n.kind === "type" && (n.active || (assets.data ?? []).some((a) => a.type_code === n.code))),
  })).filter((g) => g.types.length);
  const counts = useMemo(() => {
    const c = new Map<string, number>();
    (all.data ?? []).filter((a) => !scope.dept || a.category === scope.dept).forEach((a) => c.set(a.store_code, (c.get(a.store_code) ?? 0) + 1)); return c;
  }, [all.data, scope.dept]);
  const storeList = (stores.data ?? []).filter((s) => (!scope.zone || s.zone_id === scope.zone) && (!q || `${s.name} ${s.store_code}`.toLowerCase().includes(q.toLowerCase())));
  const cur = stores.data?.find((s) => s.store_code === store);

  if (stores.isLoading) return <Loading />;
  if (stores.error) return <ErrorBox error={stores.error} onRetry={() => stores.refetch()} />;
  if (!cur) {
    return (
      <>
        <p className="muted">{t("chooseBranch")}</p>
        <FilterBar sources={["assets"]} store={false} testId="assets-filter" />
        <input className="input" type="search" aria-label={t("search")} placeholder={t("search")} value={q} onChange={(e) => setQ(e.target.value)} style={{ marginBottom: 10 }} />
        {all.error && !all.data && <ErrorBox error={all.error} onRetry={() => all.refetch()} />}
        {storeList.length === 0 ? <Empty text={t("reg_noBranches")} /> : <div className="pick-list all" data-testid="branch-list">
          {storeList.map((s) => (
            <button key={s.store_code} className="pick-row" style={{ textAlign: "start" }} onClick={() => setParams(Object.fromEntries(Object.entries({ store: s.store_code, dept: scope.dept, zone: scope.zone }).filter(([, v]) => v)) as Record<string, string>)}>
              <span style={{ minWidth: 0 }}><b>{s.name}</b> <span className="code num">{s.store_code}</span>{!s.active && <> <span className="pill p-warn">{t("inactive")}</span></>}</span>
              <span className={`pill ${counts.get(s.store_code) ? "p-info" : "p-none"}`}>{all.data ? nf(counts.get(s.store_code) ?? 0) : "—"} {t("unitsCount")}</span>
            </button>
          ))}
        </div>}
      </>
    );
  }
  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
        <button className="btn" onClick={() => setParams(Object.fromEntries(Object.entries({ dept: scope.dept, zone: scope.zone }).filter(([, v]) => v)) as Record<string, string>)}>{t("back")}</button>
        <h2 style={{ margin: 0 }}>{cur.name} <span className="code num">{cur.store_code}</span></h2>
      </div>
      <p className="code">{t("regHint")}</p>
      {scope.dept && <p style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", margin: "0 0 10px" }} data-testid="reg-filter">
        <span>{t("reg_filterOn")} <b>{unitDepts.filter((d) => d.code === scope.dept).map((d) => (lang === "ar" ? d.name_ar : d.name_en))}</b></span>
        <button className="btn sm" onClick={() => scope.set("dept", null)} data-testid="reg-filter-clear"><Icon name="x" size={14} />{t("reg_showAll")}</button></p>}
      <Loaded of={[assets, cat, depts]}>{() => groups.length === 0 ? <Empty text={t("cat_noTypes")} /> : (
        <div style={{ display: "grid", gap: 12 }}>
          {groups.map(({ dept: d, types }) => (
            <div key={d.code} style={{ display: "grid", gap: 10 }} data-testid={`reg-dept-${d.code}`}>
              <h3 style={{ margin: "6px 0 0", display: "flex", gap: 8, alignItems: "center" }}><Icon name={d.icon} size={18} />{lang === "ar" ? d.name_ar : d.name_en}</h3>
              {types.map((ty) => {
                const units = (assets.data ?? []).filter((x) => x.type_code === ty.code).sort((x, y) => x.number - y.number);
                const path = catalogPath(cat.data ?? [], ty.code, lang);
                const grid = ty.max_number <= 30;
                const next = Array.from({ length: ty.max_number }, (_, i) => i + 1).find((n) => !byKey.has(`${ty.code}-${n}`));
                return (
                  <section key={ty.code} className="card glass" style={{ padding: 14 }} data-testid={`reg-${ty.code}`}>
                    <h4 style={{ margin: "0 0 8px", display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                      {path && <span className="muted">{path} ›</span>}<TypeName code={ty.code} /> <span className="code">{ty.code === "FRESH" ? "Fresh" : ty.code}</span>
                      {!ty.active && <span className="pill p-warn">{t("inactive")}</span>}
                    </h4>
                    <div className="chips">
                      {grid ? [...Array.from({ length: ty.max_number }, (_, i) => i + 1), ...units.map((u) => u.number).filter((n) => n > ty.max_number)].map((n) => {
                        const u = byKey.get(`${ty.code}-${n}`);
                        if (!u && !ty.active) return null;
                        return (
                          <button key={n} type="button" className={`chip num ${u && !u.active ? "c-warn" : ""}`} aria-pressed={!!u} style={{ minWidth: 52 }}
                            aria-label={`${ty.code}-${n} ${u ? t("registered") : t("notRegistered")}`} disabled={m.create.isPending || (!u && !canRegister)}
                            onClick={() => (u ? setOpen(u) : setReg({ ty, number: n, choose: false }))}>{n}</button>
                        );
                      }) : units.map((u) => <button key={u.id} type="button" className={`chip num ${u.active ? "" : "c-warn"}`} aria-pressed onClick={() => setOpen(u)}>{u.label}{u.name ? ` · ${u.name}` : ""}</button>)}
                      {!grid && ty.active && next && (
                        <button type="button" className="chip" disabled={m.create.isPending || !canRegister} onClick={() => setReg({ ty, number: next, choose: true })} data-testid={`reg-add-${ty.code}`}>
                          <Icon name="plus" size={14} /> {ty.code === "AC" ? t("addAc") : t("u_addUnit")}</button>
                      )}
                    </div>
                  </section>
                );
              })}
            </div>
          ))}
        </div>
      )}</Loaded>
      {reg && <RegisterUnit ty={reg.ty} number={reg.number} choose={reg.choose} store={cur} taken={(n) => byKey.has(`${reg.ty.code}-${n}`)} onClose={() => setReg(null)} />}
      {open && <AssetForm a={open} onClose={() => setOpen(null)} />}
    </>
  );
}

/** Confirms a new unit before it is registered; types with many numbers also choose the number written on the unit. */
function RegisterUnit({ ty, number, choose, store, taken, onClose }: { ty: CatalogNode; number: number; choose: boolean; store: { name: string; store_code: string }; taken: (n: number) => boolean; onClose: () => void }) {
  const { t, nf } = useI18n(); const m = useAssetMutations(); const typeName = useTypeName(); const toast = useToast(); const toastErr = useErrorToast();
  const [v, setV] = useState(String(number));
  const n = Number(v); const inRange = /^\d+$/.test(v) && n >= 1 && n <= ty.max_number; const used = inRange && taken(n);
  const range = `${t("reg_numberHint")} ${nf(ty.max_number)}`;
  async function save() {
    if (!inRange || used || m.create.isPending) return;
    try { await m.create.mutateAsync([{ store_code: store.store_code, type_code: ty.code, number: n }]); toast(t("saved"), "ok"); onClose(); } catch (e) { toastErr(e); }
  }
  return (
    <Modal title={t("reg_confirmTitle")} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>{t("cancel")}</button>
        <button className="btn pri" disabled={!inRange || used || m.create.isPending} onClick={save} data-testid="reg-confirm">{t("reg_do")}</button></>}>
      <div style={{ display: "grid", gap: 10 }}>
        <p style={{ margin: 0 }} data-testid="reg-what"><b>{typeName(ty.code)}{inRange && <> <bdi>{unitCode(ty.code, n)}</bdi></>}</b> — {store.name} <bdi className="code num">{store.store_code}</bdi></p>
        {choose && <Field label={t("reg_number")} hint={range} error={used ? t("reg_taken") : v && !inRange ? range : undefined}>
          <input className="input num" type="number" inputMode="numeric" min={1} max={ty.max_number} value={v} onChange={(e) => setV(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); save(); } }} data-testid="reg-number" />
        </Field>}
        <p className="code" style={{ margin: 0 }}>{t("reg_confirmHint")}</p>
      </div>
    </Modal>
  );
}

function AssetForm({ a, onClose }: { a: Asset; onClose: () => void }) {
  const { staff } = useAuth(); const isAdmin = staff?.role === "admin";
  // the database refuses the whole save when it holds a change the person may not make (_asset_perm_guard)
  const can = useCan(); const canEdit = isAdmin || can("equipment.edit"); const canActivate = isAdmin || can("equipment.activate");
  const { t, lang } = useI18n(); const stores = useStores(); const m = useAssetMutations(); const typeName = useTypeName();
  const toast = useToast(); const toastErr = useErrorToast(); const { ask, node } = useConfirm();
  // after migration 37 a branch change is a logged move (unit page); the database refuses a direct one
  const moves = useAssetTransfers(a.id); const logged = moves.data?.available !== false;
  const [f, setF] = useState({ store_code: a.store_code, active: a.active, notes: a.notes ?? "", name: a.name ?? "", brand: a.brand ?? "", model: a.model ?? "",
    serial_no: a.serial_no ?? "", install_date: a.install_date ?? "", specs: Object.entries(a.specs ?? {}) as [string, string][] });
  async function save() {
    const { specs, problem } = specsOf(f.specs);
    if (canEdit && problem) { toast(t(problem === "dup" ? "reg_specDup" : "reg_specNoName"), "bad"); return; }
    // the unit-data fields (migration 31) are sent only when changed, so ordinary edits work on any database version
    const extra: Record<string, unknown> = {};
    const put = (k: "name" | "brand" | "model" | "serial_no" | "install_date", v: string) => { const nv = v.trim() || null; if (nv !== (a[k] ?? null)) extra[k] = nv; };
    if (canEdit) { put("name", f.name); put("brand", f.brand); put("model", f.model); put("serial_no", f.serial_no); put("install_date", f.install_date); }
    if (canEdit && JSON.stringify(specs) !== JSON.stringify(a.specs ?? {})) extra.specs = specs;
    try {
      await m.update.mutateAsync({ id: a.id, ...(canEdit && !logged && f.store_code !== a.store_code ? { store_code: f.store_code } : {}),
        ...(canActivate ? { active: f.active } : {}), ...(canEdit ? { notes: f.notes.trim() || null } : {}), ...extra });
      toast(t("saved"), "ok"); onClose();
    } catch (e) { toastErr(e); }
  }
  async function remove() {
    if (!(await ask(`${t("deleteConfirm")} ${a.label}${qm(lang)}`, true))) return;
    try { await m.remove.mutateAsync(a.id); toast(t("deleted"), "ok"); onClose(); } catch (e) { toastErr(e); }
  }
  const setSpec = (i: number, k: 0 | 1, v: string) => setF({ ...f, specs: f.specs.map((s, j) => (j === i ? (k === 0 ? [v, s[1]] : [s[0], v]) : s)) as [string, string][] });
  return (
    <Modal title={`${a.label} — ${typeName(a.type_code)}`} onClose={onClose}
      footer={<>
        {isAdmin && <button className="btn danger" style={{ marginInlineEnd: "auto" }} onClick={remove}>{t("delete")}</button>}
        <button className="btn" onClick={onClose}>{t("cancel")}</button>
        {(canEdit || canActivate) && <button className="btn pri" disabled={m.update.isPending} onClick={save} data-testid="asset-save">{t("save")}</button>}</>}>
      <div style={{ display: "grid", gap: 12 }}>
        {!canEdit && <div className="banner info" style={{ margin: 0 }} data-testid="asset-perm-note">{t(canActivate ? "reg_activeOnly" : "reg_viewOnly")}</div>}
        <fieldset className="plain" disabled={!canEdit} style={{ display: "grid", gap: 12 }}>
        <Field label={t("u_name")} hint={t("u_nameHint")}><input className="input" maxLength={120} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} data-testid="asset-name" /></Field>
        <div className="g3">
          <Field label={t("u_brand")}><input className="input" maxLength={80} value={f.brand} onChange={(e) => setF({ ...f, brand: e.target.value })} data-testid="asset-brand" /></Field>
          <Field label={t("u_model")}><input className="input" maxLength={80} value={f.model} onChange={(e) => setF({ ...f, model: e.target.value })} /></Field>
          <Field label={t("u_serial")}><input className="input" dir="ltr" maxLength={80} value={f.serial_no} onChange={(e) => setF({ ...f, serial_no: e.target.value })} data-testid="asset-serial" /></Field>
        </div>
        <Field label={t("u_installDate")}><input className="input num" type="date" value={f.install_date} onChange={(e) => setF({ ...f, install_date: e.target.value })} /></Field>
        <div style={{ display: "grid", gap: 6 }} data-testid="asset-specs">
          <b>{t("u_specs")}</b>
          {f.specs.map(([k, v], i) => (
            <div key={i} style={{ display: "flex", gap: 6 }}>
              <input className="input" style={{ flex: 1, minWidth: 0 }} placeholder={t("u_specKey")} aria-label={t("u_specKey")} value={k} onChange={(e) => setSpec(i, 0, e.target.value)} />
              <input className="input" style={{ flex: 1, minWidth: 0 }} placeholder={t("u_specValue")} aria-label={t("u_specValue")} value={v} onChange={(e) => setSpec(i, 1, e.target.value)} />
              <button type="button" className="iconbtn" aria-label={t("remove")} onClick={() => setF({ ...f, specs: f.specs.filter((_, j) => j !== i) })}><Icon name="x" size={14} /></button>
            </div>
          ))}
          <button type="button" className="btn ghost sm" style={{ justifySelf: "start" }} onClick={() => setF({ ...f, specs: [...f.specs, ["", ""]] })} data-testid="asset-add-spec">
            <Icon name="plus" size={14} />{t("u_addSpec")}</button>
        </div>
        {logged ? (
          <p className="code" style={{ margin: 0 }} data-testid="asset-move-hint">{t("mv_fromUnitPage")}</p>
        ) : (
          <Field label={t("moveToBranch")}>
            <select className="input" value={f.store_code} onChange={(e) => setF({ ...f, store_code: e.target.value })}>
              {stores.data?.map((s) => <option key={s.store_code} value={s.store_code}>{s.name} · {s.store_code}</option>)}
            </select>
          </Field>
        )}
        <Field label={t("notes")}><textarea className="input" maxLength={500} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        </fieldset>
        <label className="check"><input type="checkbox" checked={f.active} disabled={!canActivate} onChange={(e) => setF({ ...f, active: e.target.checked })} data-testid="asset-active" />{t("active")}</label>
        {canEdit && !canActivate && <p className="code" style={{ margin: 0 }}>{t("reg_noActivate")}</p>}
        <p className="code" style={{ margin: 0 }}>{t("assetHistoryKept")}</p>
        <Link className="btn" to={`/asset/${a.id}`} style={{ justifySelf: "start" }} data-testid="asset-history-link"><Icon name="timeline" size={16} />{t("unitHistory")}</Link>
      </div>
      {node}
    </Modal>
  );
}

function ZoneTechs() {
  const { t, lang, nf } = useI18n();
  const zones = useZones(); const staff = useStaff(); const zt = useZoneTechs(); const m = useZoneTechMutations(); const depts = useDepartments();
  const toastErr = useErrorToast(); const toast = useToast(); const { ask, node } = useConfirm();
  if (zones.isLoading || staff.isLoading || zt.isLoading || depts.isLoading) return <Loading />;
  const failed = [zones, staff, zt, depts].find((x) => x.error);
  if (failed) return <ErrorBox error={failed.error} onRetry={() => [zones, staff, zt, depts].filter((x) => x.error).forEach((x) => void x.refetch())} />;
  if (!zones.data?.length) return <Empty />;
  const name = (id: string) => staff.data?.find((s) => s.id === id)?.full_name ?? "—";
  const off = (id: string) => staff.data?.find((s) => s.id === id)?.active === false;
  async function run(p: Promise<unknown>) { try { await p; toast(t("saved"), "ok"); } catch (e) { toastErr(e); } }
  async function removeTech(zoneId: string, dep: Department, staffId: string) {
    const z = zones.data?.find((x) => x.id === zoneId); const ar = lang === "ar";
    const text = t("zt_removeQ").replace("{who}", () => name(staffId)).replace("{dept}", () => (ar ? dep.name_ar : dep.name_en)).replace("{zone}", () => (ar ? z?.name_ar : z?.name_en) ?? "");
    if (await ask(text, true)) await run(m.remove.mutateAsync({ zone_id: zoneId, staff_id: staffId, discipline: dep.code }));
  }
  // departments that use zone technicians (Settings → Departments); a department keeps its group while it has assignments
  const groups = (depts.data ?? []).filter((x) => x.zone_techs || (zt.data ?? []).some((a) => a.discipline === x.code));
  const Group = ({ zoneId, dep }: { zoneId: string; dep: Department }) => {
    const d: AssetCategory = dep.code;
    // refrigeration keeps the zone's own limit (zone settings) when set; otherwise the department's limit
    const lim = (d === "refrigeration" ? zoneRfLimit(zones.data?.find((z) => z.id === zoneId)) : null) ?? dep.zone_tech_limit;
    const cur = (zt.data ?? []).filter((x) => x.zone_id === zoneId && x.discipline === d);
    // the department's built-in technician role, or (department without one) staff whose access the admin sets
    const role = dep.builtin_role ?? "custom";
    const options = (staff.data ?? []).filter((s) => s.active && s.role === role && !cur.some((c) => c.staff_id === s.id));
    const full = lim !== null && cur.filter((c) => !off(c.staff_id)).length >= lim;   // a deactivated person takes no place
    const title = d === "refrigeration" ? t("refrigerationTechs") : d === "ac" ? t("acTechs") : `${t("zoneTechsOf")} ${lang === "ar" ? dep.name_ar : dep.name_en}`;
    return (
      <div style={{ marginTop: 8 }} data-testid={`zt-${d}`}>
        <div className="q" style={{ margin: "4px 0" }}>{title}{d === "refrigeration" || lim !== null ? <span className="code num" data-testid={d === "refrigeration" ? "zt-limit" : `zt-limit-${d}`}> ({lim === null ? t("noLimit") : `${t("maxShort")} ${nf(lim)}`})</span> : null}</div>
        <div className="chips">
          {cur.length === 0 && <span className="pill p-warn">{t("noTechs")}</span>}
          {cur.map((c) => (
            <span key={c.staff_id} className="pill p-info" style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>{name(c.staff_id)}{off(c.staff_id) && ` (${t("inactive")})`}
              <button className="iconbtn" style={{ width: 34, height: 34 }} aria-label={`${t("removeTech")} ${name(c.staff_id)}`}
                onClick={() => removeTech(zoneId, dep, c.staff_id)}><Icon name="x" size={14} /></button>
            </span>
          ))}
        </div>
        {full ? <p className="code" style={{ margin: "6px 0 0" }}>{t("zoneLimitReached")}</p> : !dep.zone_techs ? null : (
          <select className="input" style={{ marginTop: 6 }} value="" aria-label={`${t("addTech")} — ${title}`}
            onChange={(e) => e.target.value && run(m.add.mutateAsync({ zone_id: zoneId, staff_id: e.target.value, discipline: d }))}>
            <option value="">{t("addTech")}…</option>
            {options.map((s) => <option key={s.id} value={s.id}>{s.full_name}</option>)}
          </select>
        )}
      </div>
    );
  };
  return (
    <div className="storelist">
      {node}
      {zones.data.filter((z) => z.active).map((z) => (
        <article key={z.id} className="sc" data-testid={`zone-${z.code}`}>
          <h3 style={{ margin: 0 }}>{lang === "ar" ? z.name_ar : z.name_en} <span className="code">{z.code}</span></h3>
          {groups.length === 0 ? <p className="code">{t("noZoneTechDepts")}</p> : groups.map((dep) => <Group key={dep.code} zoneId={z.id} dep={dep} />)}
        </article>
      ))}
    </div>
  );
}

/** Preventive-maintenance intervals moved to "Maintenance & Facilities Settings" (units, approval, overrides). Read-only here. */
function Plans() {
  const { t } = useI18n(); const cat = useCatalog();
  const plans = usePlans();
  if (plans.isLoading || cat.isLoading) return <Loading />;
  if (plans.error || cat.error) return <ErrorBox error={plans.error ?? cat.error} onRetry={() => { plans.refetch(); cat.refetch(); }} />;
  return (
    <div className="grid" style={{ maxWidth: 640 }} data-testid="plans">
      <div className="banner info" style={{ margin: 0 }}>{t("plansMoved")}
        <Link className="btn pri" to="/admin/maintenance-settings" style={{ marginInlineStart: "auto" }} data-testid="open-maint-settings">{t("openMaintSettings")}</Link></div>
      {(cat.data ?? []).filter((x) => x.kind === "type" && x.active).map((x) => x.code).map((ty) => {
        const p = plans.data?.find((x) => x.type_code === ty);
        return (
          <div key={ty} className="rowitem" data-testid={`plan-${ty}`}>
            <span><b><TypeName code={ty} /></b> <span className="code">{ty === "FRESH" ? "Fresh" : ty}</span></span>
            <span className="muted num">{p ? `${p.interval_value ?? p.interval_days} ${t(`unit_${p.interval_unit ?? "day"}` as TKey)}` : t("noPlanSet")}
              {p && !p.active ? <span className="pill p-warn" style={{ marginInlineStart: 6 }}>{t("inactive")}</span> : p && <span className={`pill ${p.approved ? "p-ok" : "p-warn"}`} style={{ marginInlineStart: 6 }}>{t(p.approved ? "planApproved" : "planNeedsApproval")}</span>}</span>
          </div>
        );
      })}
    </div>
  );
}