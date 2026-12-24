import { useEffect, useMemo, useState, type ReactNode } from "react";
import { TypeName } from "../../components/TypeName";
import { Shell } from "../../components/Shell";
import { Empty, ErrorBox, Field, Loading, Modal, useConfirm, useErrorToast, useToast } from "../../components/ui";
import { Icon } from "../../components/icons";
import { useInvalidate, useSettings, useStaff, useStores, useZones } from "../../lib/api";
import { supabase } from "../../lib/supabase";
import { useAssets, usePlans, useZoneTechs } from "../../lib/maint";
import { useResetSettings } from "../../lib/audits";
import { UNIT_MAX, nextWeekday, useManagerScopes, useMyPlanTypes, usePlanHistory, usePlanOverrides, usePolicyMutations, useStoreImpact, validInterval, weekdayOf, type PlanInput } from "../../lib/policies";
import { useSettingsDraft } from "../../lib/settingsDraft";
import { qm } from "../../lib/fill";
import { useI18n, type TKey } from "../../lib/i18n";
import { type AssetType, type DueBasis, type IntervalUnit, type ManagerScope, type MaintenancePlan, type Store } from "../../lib/types";
import { AuditSettingsCard } from "./Settings";
import { unitDepts, useDepartments, type Department, type UnitCheck } from "../../lib/filters";
import { catalogTree, useCatalog, useTypeName } from "../../lib/catalog";

const UNITS: IntervalUnit[] = ["day", "week", "month"];

/** Admin: every maintenance & facilities policy in one place. Values are stored in the database and enforced by the server. */
export default function MaintenanceSettings() {
  const { t } = useI18n();
  return (
    <Shell title={t("maintSettings")}>
      <p className="muted" style={{ marginTop: 0 }}>{t("maintSettingsHint")}</p>
      <div className="grid" style={{ maxWidth: 980 }}>
        <DepartmentsCard />
        <PlansCard />
        <OverridesCard />
        <InactiveStoresCard />
        <SettingsSection title={t("secFaultClose")} keys={["fault_close_policy", "fault_close_require_photo", "fault_close_require_before_photo"]} testId="sec-fault-close">
          {(f, set) => (
            <>
              <div className="chips" role="radiogroup" aria-label={t("secFaultClose")} style={{ flexDirection: "column", alignItems: "stretch" }}>
                {(["direct", "manager", "admin"] as const).map((v) => (
                  <button key={v} type="button" role="radio" aria-checked={f.fault_close_policy === v} aria-pressed={f.fault_close_policy === v} className="chip c-ok"
                    style={{ justifyContent: "flex-start", textAlign: "start" }} onClick={() => set("fault_close_policy", v)} data-testid={`fc-${v}`}>{t(`fc_${v}` as TKey)}</button>
                ))}
              </div>
              <Check k="fault_close_require_photo" f={f} set={set} label={t("fcRequirePhoto")} />
              <Check k="fault_close_require_before_photo" f={f} set={set} label={t("fcRequireBefore")} />
              <p className="code" style={{ margin: 0 }}>{t("fcHint")}</p>
            </>
          )}
        </SettingsSection>
        <SettingsSection title={t("secPmAudits")} keys={["pm_count_scheduled_audits", "pm_count_spot_audits", "pm_count_fault_audits"]} testId="sec-pm">
          {(f, set) => (
            <>
              <p className="code" style={{ margin: 0 }}>{t("pmAuditsHint")}</p>
              <Check k="pm_count_scheduled_audits" f={f} set={set} label={t("pmScheduled")} />
              <Check k="pm_count_spot_audits" f={f} set={set} label={t("pmSpot")} />
              <Check k="pm_count_fault_audits" f={f} set={set} label={t("pmFault")} />
            </>
          )}
        </SettingsSection>
        <SettingsSection title={t("secManager")} keys={["mm_can_review_audits", "mm_can_approve_fault_close", "mm_can_reopen_faults"]} testId="sec-manager"
          extra={<ManagerScopeEditor />}>
          {(f, set) => (
            <>
              <p className="code" style={{ margin: 0 }}>{t("mmHint")}</p>
              <Check k="mm_can_review_audits" f={f} set={set} label={t("mmCanReview")} />
              <Check k="mm_can_approve_fault_close" f={f} set={set} label={t("mmCanApprove")} />
              <Check k="mm_can_reopen_faults" f={f} set={set} label={t("mmCanReopen")} />
            </>
          )}
        </SettingsSection>
        <SettingsSection title={t("secNotify")} keys={["notify_managers_on_fault", "notify_branch_manager_on_audit_fault"]} testId="sec-notify">
          {(f, set) => (
            <>
              <Check k="notify_managers_on_fault" f={f} set={set} label={t("notifyManagers")} />
              <Check k="notify_branch_manager_on_audit_fault" f={f} set={set} label={t("notifyBmAudit")} />
            </>
          )}
        </SettingsSection>
        <AuditSettingsCard />
      </div>
    </Shell>
  );
}

type Vals = Record<string, unknown>;
function Check({ k, f, set, label }: { k: string; f: Vals; set: (k: string, v: unknown) => void; label: string }) {
  return <label className="check"><input type="checkbox" checked={f[k] === true} onChange={(e) => set(k, e.target.checked)} data-testid={`set-${k}`} />{label}</label>;
}

/** A group of app_settings keys: shows the stored values, saves them together (validated again by the database), restores defaults. */
function SettingsSection({ title, keys, children, extra, testId }: { title: string; keys: string[]; children: (f: Vals, set: (k: string, v: unknown) => void) => ReactNode;
  extra?: ReactNode; testId?: string }) {
  const { t } = useI18n(); const settings = useSettings(); const inv = useInvalidate(); const toast = useToast(); const toastErr = useErrorToast();
  const reset = useResetSettings(); const { ask, node } = useConfirm();
  const { f, set, changed, save: saveDraft, clear } = useSettingsDraft(keys); const [busy, setBusy] = useState(false);
  const dirty = changed.length > 0;
  async function save() {
    setBusy(true);
    try { await saveDraft(); await inv("settings"); toast(t("saved"), "ok"); } catch (e) { toastErr(e); }
    setBusy(false);
  }
  async function restore() {
    if (!(await ask(`${t("resetSectionAsk")} ${title}`, true))) return;
    try { await reset.mutateAsync(keys); clear(); toast(t("saved"), "ok"); } catch (e) { toastErr(e); }
  }
  return (
    <section className="card glass" data-testid={testId}>
      <h3 className="ttl">{title}</h3>
      {settings.isLoading ? <Loading /> : settings.error ? <ErrorBox error={settings.error} onRetry={() => settings.refetch()} /> : (
        <div style={{ display: "grid", gap: 10 }}>
          {children(f, set)}
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, flexWrap: "wrap" }}>
            <button className="btn" disabled={busy || reset.isPending} onClick={restore}>{t("resetSection")}</button>
            <button className="btn pri" disabled={busy || !dirty} onClick={save} data-testid={testId ? `${testId}-save` : undefined}>{t("save")}</button>
          </div>
        </div>
      )}
      {extra}
      {node}
    </section>
  );
}

/* ── plans per unit type ── */
export function PlansCard() {
  const { t, lang } = useI18n(); const plans = usePlans(); const cat = useCatalog(); const depts = useDepartments(); const mine = useMyPlanTypes();
  if (plans.isLoading || mine.isLoading) return <section className="card glass"><Loading /></section>;
  if (plans.error || mine.error) return <section className="card glass"><ErrorBox error={plans.error ?? mine.error} onRetry={() => { plans.refetch(); mine.refetch(); }} /></section>;
  const regErr = (cat.data ? null : cat.error) ?? (depts.data ? null : depts.error);
  if (regErr) return <section className="card glass"><ErrorBox error={regErr} onRetry={() => { cat.refetch(); depts.refetch(); }} /></section>;
  // only the types this person may change: the database refuses the others
  const may = (code: string) => !mine.data || mine.data.includes(code);
  const list = (plans.data ?? []).filter((p) => may(p.type_code));
  const unapproved = list.some((p) => p.active && !p.approved);
  // every equipment type in the catalog, per department; a type without a plan shows "no plan" and can get one here
  const groups = (depts.data ?? []).filter((d) => d.active && d.source === "assets").map((d) => ({
    d, types: catalogTree(cat.data ?? [], d.code).map((x) => x.node).filter((n) => n.kind === "type" && may(n.code) && (n.active || list.some((p) => p.type_code === n.code))),
  })).filter((g) => g.types.length);
  return (
    <section className="card glass" data-testid="sec-plans">
      <h3 className="ttl">{t("secPlans")}</h3>
      {unapproved && <div className="banner warn" data-testid="plans-unapproved">{t("plansReviewBanner")}</div>}
      <p className="code" style={{ marginTop: 0 }}>{t("plan_futureHint")}</p>
      {!groups.length && <Empty />}
      <div style={{ display: "grid", gap: 14 }}>
        {groups.map(({ d, types }) => (
          <div key={d.code} style={{ display: "grid", gap: 10 }} data-testid={`plans-dept-${d.code}`}>
            <h4 style={{ margin: 0, display: "flex", gap: 8, alignItems: "center" }}><Icon name={d.icon} size={16} />{lang === "ar" ? d.name_ar : d.name_en}</h4>
            {types.map((n) => <PlanRow key={n.code} type={n.code} plan={list.find((p) => p.type_code === n.code)} />)}
          </div>
        ))}
      </div>
    </section>
  );
}

function PlanRow({ type, plan }: { type: AssetType; plan?: MaintenancePlan }) {
  const { t, df, lang } = useI18n(); const { savePlan, deletePlan } = usePolicyMutations(); const toast = useToast(); const toastErr = useErrorToast();
  const { ask, node: confirmNode } = useConfirm(); const typeName = useTypeName(); const [showHist, setShowHist] = useState(false);
  const hist = usePlanHistory(type, showHist); const staff = useStaff();
  const init = (): PlanInput => ({ type_code: type, interval_value: plan?.interval_value ?? plan?.interval_days ?? 0, interval_unit: plan?.interval_unit ?? "day",
    active: plan?.active ?? true, approved: plan?.approved ?? false, due_basis: plan?.due_basis ?? "last_service", change_effect: plan?.change_effect ?? "immediate",
    anchor_date: plan?.anchor_date ?? null });
  const [f, setF] = useState<PlanInput>(init);
  useEffect(() => { setF(init()); }, [plan?.updated_at]);
  const ok = validInterval(f.interval_value, f.interval_unit);
  async function save() {
    if (!ok) return toastErr(new Error("INVALID_SETTING"));
    try { await savePlan.mutateAsync(f); toast(t("saved"), "ok"); } catch (e) { toastErr(e); }
  }
  async function del() {
    if (!(await ask(`${t("plan_deleteConfirm")} ${typeName(type)}${qm(lang)}`, true))) return;
    try { await deletePlan.mutateAsync(type); toast(t("deleted"), "ok"); } catch (e) { toastErr(e); }
  }
  const wd = weekdayOf(f.anchor_date);
  return (
    <div className="card" style={{ padding: 12, display: "grid", gap: 8 }} data-testid={`plan-${type}`}>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <b><TypeName code={type} /></b> <span className="code">{type}</span>
        {!plan ? <span className="pill p-none">{t("noPlanForType")}</span>
          : plan.approved ? <span className="pill p-ok">{t("planApproved")} · {df(plan.approved_at)}</span>
          : <span className="pill p-warn" data-testid={`plan-${type}-needs`}>{t("planNeedsApproval")}</span>}
      </div>
      <div className="grid g4" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))" }}>
        <Field label={t("intervalValue")} hint={`1 – ${UNIT_MAX[f.interval_unit]}`} error={!ok && f.interval_value ? t("pol_outOfRange") : undefined}>
          <input className="input num" type="number" min={1} max={UNIT_MAX[f.interval_unit]} value={f.interval_value || ""} aria-label={`${t("intervalValue")} ${type}`}
            onChange={(e) => setF({ ...f, interval_value: Math.trunc(Number(e.target.value)) })} />
        </Field>
        <Field label={t("pol_unit")}>
          <select className="input" value={f.interval_unit} onChange={(e) => setF({ ...f, interval_unit: e.target.value as IntervalUnit })} aria-label={`${t("pol_unit")} ${type}`}>
            {UNITS.map((u) => <option key={u} value={u}>{t(`unit_${u}` as TKey)}</option>)}
          </select>
        </Field>
      </div>
      <div className="grid g2">
        <Field label={t("dueBasis")}>
          <select className="input" value={f.due_basis} onChange={(e) => setF({ ...f, due_basis: e.target.value as DueBasis })}>
            {(["last_service", "schedule"] as const).map((b) => <option key={b} value={b}>{t(`basis_${b}` as TKey)}</option>)}
          </select>
        </Field>
        <Field label={t("changeEffect")}>
          <select className="input" value={f.change_effect} onChange={(e) => setF({ ...f, change_effect: e.target.value as PlanInput["change_effect"] })}>
            {(["immediate", "next_cycle"] as const).map((b) => <option key={b} value={b}>{t(`effect_${b}` as TKey)}</option>)}
          </select>
        </Field>
      </div>
      {f.due_basis === "schedule" && (
        <div className="grid g2">
          <Field label={t("anchorDate")} hint={wd !== null ? t(`wd_${wd}` as TKey) : undefined}>
            <input className="input num" type="date" value={f.anchor_date ?? ""} onChange={(e) => setF({ ...f, anchor_date: e.target.value || null })} data-testid={`plan-${type}-anchor`} />
          </Field>
          <Field label={t("plan_weekday")}>
            <span style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              <select className="input" style={{ flex: 1, minWidth: 120 }} value={wd ?? ""} aria-label={`${t("plan_weekday")} ${type}`}
                onChange={(e) => e.target.value !== "" && setF({ ...f, anchor_date: nextWeekday(Number(e.target.value)) })} data-testid={`plan-${type}-weekday`}>
                <option value="">—</option>
                {[6, 0, 1, 2, 3, 4, 5].map((d) => <option key={d} value={d}>{t(`wd_${d}` as TKey)}</option>)}
              </select>
              <button type="button" className="btn sm" onClick={() => setF({ ...f, anchor_date: nextWeekday(6) })} data-testid={`plan-${type}-sat`}>{t("plan_nextSat")}</button>
            </span>
          </Field>
        </div>
      )}
      <div style={{ display: "flex", gap: 14, flexWrap: "wrap", alignItems: "center" }}>
        <label className="check"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />{t("planActive")}</label>
        <label className="check"><input type="checkbox" checked={f.approved} onChange={(e) => setF({ ...f, approved: e.target.checked })} data-testid={`plan-${type}-approved`} />{t("planApproved")}</label>
        <span style={{ marginInlineStart: "auto", display: "flex", gap: 6, flexWrap: "wrap" }}>
          <button type="button" className="btn sm" aria-expanded={showHist} onClick={() => setShowHist(!showHist)} data-testid={`plan-${type}-history`}>{t("plan_history")}</button>
          {plan && <button type="button" className="btn sm danger" disabled={deletePlan.isPending} onClick={del} data-testid={`plan-${type}-delete`}>{t("plan_delete")}</button>}
          <button className="btn pri" disabled={savePlan.isPending || !ok} onClick={save} data-testid={`plan-${type}-save`}>{t("savePlan")}</button>
        </span>
      </div>
      {showHist && (
        <div className="rowlist" data-testid={`plan-${type}-hist`}>
          {hist.isLoading ? <Loading /> : hist.error ? <ErrorBox error={hist.error} onRetry={() => hist.refetch()} /> : !hist.data?.length ? <span className="muted">{t("plan_noHistory")}</span> : hist.data.map((h) => (
            <div key={h.id} className="rowitem" style={{ padding: "6px 10px", alignItems: "flex-start" }}>
              <span style={{ minWidth: 0 }}><b>{["insert", "update", "delete"].includes(h.action) ? t(`pol_h_${h.action}` as TKey) : h.action}</b> · {df(h.at)} · {h.actor_name ?? staff.data?.find((s) => s.id === h.actor_staff)?.full_name ?? "—"}
                <br /><span className="code" style={{ wordBreak: "break-word" }}>{planChange(h.detail, t, lang === "ar" ? "←" : "→")}</span></span>
            </div>
          ))}
        </div>
      )}
      {confirmNode}
    </div>
  );
}

/** "Interval: 1 → 2 · Interval unit: day → week" from an audit row's detail. */
const PLAN_FIELDS: Record<string, [TKey, string?]> = { interval_value: ["intervalValue"], interval_unit: ["pol_unit", "unit_"], approved: ["planApproved"], active: ["planActive"],
  due_basis: ["dueBasis", "basis_"], anchor_date: ["anchorDate"], change_effect: ["changeEffect", "effect_"] };
function planChange(d: Record<string, unknown> | null, t: (k: TKey) => string, arrow: string) {
  if (!d) return "";
  return Object.entries(PLAN_FIELDS).filter(([k]) => k in d).map(([k, [label, prefix]]) => {
    const show = (v: unknown) => (v == null ? "—" : typeof v === "boolean" ? t(v ? "yes" : "no") : prefix ? t(`${prefix}${String(v)}` as TKey) : String(v));
    const x = d[k] as { from: unknown; to: unknown } | null;
    return `${t(label)}: ${x && typeof x === "object" && "to" in x ? `${show(x.from)} ${arrow} ${show(x.to)}` : show(x)}`;
  }).join(" · ");
}

/* ── own interval for one unit ── */
function OverridesCard() {
  const { t, lang } = useI18n(); const ov = usePlanOverrides(); const assets = useAssets(null); const stores = useStores();
  const { saveOverride } = usePolicyMutations(); const toast = useToast(); const toastErr = useErrorToast();
  const [store, setStore] = useState(""); const [asset, setAsset] = useState(""); const [v, setV] = useState(0); const [u, setU] = useState<IntervalUnit>("month"); const [reason, setReason] = useState("");
  const byId = useMemo(() => new Map((assets.data ?? []).map((a) => [a.id, a])), [assets.data]);
  const { ask, node } = useConfirm();
  const cur = (ov.data ?? []).find((o) => o.asset_id === asset);
  const every = (n: number, x: IntervalUnit) => `${n} ${t(`unit_${x}` as TKey)}`;
  async function add() {
    if (!asset || !validInterval(v, u)) return toastErr(new Error("INVALID_SETTING"));
    if (cur && !(await ask(`${byId.get(asset)?.label ?? ""}: ${t("pol_ovReplace")} ${every(cur.interval_value, cur.interval_unit)} ${lang === "ar" ? "←" : "→"} ${every(v, u)}`, true))) return;
    try { await saveOverride.mutateAsync({ asset_id: asset, interval_value: v, interval_unit: u, active: true, reason: reason.trim() || null }); toast(t("saved"), "ok"); setAsset(""); setReason(""); }
    catch (e) { toastErr(e); }
  }
  return (
    <section className="card glass" data-testid="sec-overrides">
      <h3 className="ttl">{t("overrides")}</h3>
      <p className="code" style={{ marginTop: -6 }}>{t("overridesHint")}</p>
      {ov.isLoading || assets.isLoading ? <Loading /> : ov.error || assets.error ? <ErrorBox error={ov.error ?? assets.error} onRetry={() => { void ov.refetch(); void assets.refetch(); }} /> : (
        <>
          {(ov.data ?? []).length > 0 && (
            <div className="rowlist" style={{ marginBottom: 10 }}>
              {(ov.data ?? []).map((o) => {
                const a = byId.get(o.asset_id);
                return (
                  <div key={o.asset_id} className="rowitem" style={{ opacity: o.active ? 1 : 0.55 }}>
                    <span><b className="num">{a?.label ?? o.asset_id.slice(0, 8)}</b> · {a?.store_code} · <span className="num">{o.interval_value} {t(`unit_${o.interval_unit}` as TKey)}</span>
                      {o.reason && <span className="code"> · {o.reason}</span>}</span>
                    <button className="btn" onClick={() => saveOverride.mutate({ ...o, active: !o.active }, { onSuccess: () => toast(t("saved"), "ok"), onError: toastErr })}>
                      {t(o.active ? "overrideOff" : "overrideOn")}</button>
                  </div>
                );
              })}
            </div>
          )}
          <div className="grid g4">
            <Field label={t("branch")}>
              <select className="input" value={store} onChange={(e) => { setStore(e.target.value); setAsset(""); }}>
                <option value="">—</option>
                {[...new Set((assets.data ?? []).map((a) => a.store_code))].sort().map((c) => <option key={c} value={c}>{stores.data?.find((s) => s.store_code === c)?.name ?? c} ({c})</option>)}
              </select>
            </Field>
            <Field label={t("chooseAsset")}>
              <select className="input" value={asset} onChange={(e) => setAsset(e.target.value)} disabled={!store}>
                <option value="">—</option>
                {(assets.data ?? []).filter((a) => a.store_code === store && a.active).map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
              </select>
            </Field>
            <Field label={t("intervalValue")} hint={`1 – ${UNIT_MAX[u]}`} error={v && !validInterval(v, u) ? t("pol_outOfRange") : undefined}><input className="input num" type="number" min={1} max={UNIT_MAX[u]} value={v || ""} onChange={(e) => setV(Math.trunc(Number(e.target.value)))} /></Field>
            <Field label={t("pol_unit")}><select className="input" value={u} onChange={(e) => setU(e.target.value as IntervalUnit)}>{UNITS.map((x) => <option key={x} value={x}>{t(`unit_${x}` as TKey)}</option>)}</select></Field>
          </div>
          {cur && <div className="banner info" style={{ margin: "8px 0" }} data-testid="override-current">{t("pol_ovCurrent")} {every(cur.interval_value, cur.interval_unit)}{cur.active ? "" : ` (${t("inactive")})`}</div>}
          <Field label={`${t("reasonLbl")} (${t("optional")})`}><input className="input" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 8 }}>
            <button className="btn pri" disabled={!asset || !validInterval(v, u) || saveOverride.isPending} onClick={add}><Icon name="plus" size={16} />{t("addOverride")}</button>
          </div>
        </>
      )}
      {node}
    </section>
  );
}

/* ── inactive branches: impact first, reason, then reactivate ── */
function InactiveStoresCard() {
  const { t } = useI18n(); const stores = useStores(); const [pick, setPick] = useState<Store | null>(null);
  const list = (stores.data ?? []).filter((s) => !s.active);
  return (
    <section className="card glass" data-testid="sec-stores">
      <h3 className="ttl">{t("secStores")}</h3>
      <p className="code" style={{ marginTop: -6 }}>{t("secStoresHint")}</p>
      {stores.isLoading ? <Loading /> : stores.error ? <ErrorBox error={stores.error} /> : list.length === 0 ? <Empty text={t("noInactiveStores")} /> : (
        <div className="rowlist">
          {list.map((s) => (
            <div key={s.store_code} className="rowitem">
              <span><b>{s.name}</b> <span className="code num">{s.store_code}</span></span>
              <button className="btn pri" onClick={() => setPick(s)} data-testid={`reactivate-${s.store_code}`}>{t("reactivate")}</button>
            </div>
          ))}
        </div>
      )}
      {pick && <StoreActiveDialog store={pick} active onClose={() => setPick(null)} />}
    </section>
  );
}

/** Confirmation with the branch's impact and a required reason. Used here and on the branches page. */
export function StoreActiveDialog({ store, active, onClose }: { store: Pick<Store, "store_code" | "name">; active: boolean; onClose: () => void }) {
  const { t, nf } = useI18n(); const imp = useStoreImpact(store.store_code); const { setStoreActive } = usePolicyMutations();
  const toast = useToast(); const toastErr = useErrorToast(); const [reason, setReason] = useState(""); const [tried, setTried] = useState(false);
  async function go() {
    setTried(true);
    if (!reason.trim()) return;
    try { await setStoreActive.mutateAsync({ store: store.store_code, active, reason: reason.trim() }); toast(t(active ? "storeActivated" : "storeDeactivated"), "ok"); onClose(); }
    catch (e) { toastErr(e); }
  }
  const i = imp.data;
  return (
    <Modal title={`${t(active ? "reactivate" : "deactivateStore")} — ${store.name} (${store.store_code})`} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>{t("cancel")}</button>
        <button className={`btn ${active ? "pri" : "danger"}`} disabled={setStoreActive.isPending} onClick={go} data-testid="store-active-confirm">{t(active ? "reactivate" : "deactivateStore")}</button></>}>
      <div style={{ display: "grid", gap: 10 }} data-testid="store-impact">
        <b>{t("impactTitle")}</b>
        {imp.isLoading ? <Loading /> : imp.error ? <ErrorBox error={imp.error} /> : i && (
          <div className="chips">
            <span className="pill p-info num">{nf(i.assets)} {t("impactAssets")}</span>
            <span className="pill p-none num">{nf(i.faults)} {t("impactFaults")} ({nf(i.faults_open)} {t("impactOpen")})</span>
            <span className="pill p-none num">{nf(i.maintenance)} {t("impactMaint")}</span>
            <span className="pill p-none num">{nf(i.audits)} {t("impactAudits")}</span>
            <span className="pill p-none num">{nf(i.inspections)} {t("impactInspections")}</span>
          </div>
        )}
        <p className="code" style={{ margin: 0 }}>{t(active ? "secStoresHint" : "pol_storeOffHint")}</p>
        <Field label={t("reasonLbl")} error={tried && !reason.trim() ? t("reasonRequired") : undefined}>
          <textarea className="input" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="store-active-reason" />
        </Field>
      </div>
    </Modal>
  );
}

/** none / allow / deny for one row. Outside the editor, so the pressed button is the same element after saving and keeps the keyboard focus. */
function ScopeRule({ label, cur, onSet }: { label: string; cur: "allow" | "deny" | null; onSet: (e: "allow" | "deny" | null) => void }) {
  const { t } = useI18n();
  return (
    <div className="rowitem" style={{ padding: "6px 10px" }}>
      <span>{label}</span>
      <span className="chips" role="radiogroup" aria-label={label}>
        {([null, "allow", "deny"] as const).map((e) => (
          <button key={e ?? "none"} type="button" role="radio" aria-checked={cur === e} aria-pressed={cur === e} className={`chip ${e === "deny" ? "c-bad" : e === "allow" ? "c-ok" : ""}`}
            onClick={() => onSet(e)}>{e ? t(e) : t("none")}</button>
        ))}
      </span>
    </div>
  );
}

/* ── scope of each maintenance manager (sections, zones, branches; deny wins) ── */
function ManagerScopeEditor() {
  const { t, lang } = useI18n(); const staff = useStaff(); const zones = useZones(); const stores = useStores(); const scopes = useManagerScopes();
  const { addScope, removeScope } = usePolicyMutations(); const toast = useToast(); const toastErr = useErrorToast(); const depts = useDepartments(); const zt = useZoneTechs();
  const managers = (staff.data ?? []).filter((s) => s.role === "maintenance_manager");
  // technicians: the built-in technician roles of the departments, or anyone assigned to a zone as a technician
  const techRoles = new Set((depts.data ?? []).map((d) => d.builtin_role).filter(Boolean) as string[]);
  const techs = (staff.data ?? []).filter((s) => techRoles.has(s.role) || (zt.data ?? []).some((x) => x.staff_id === s.id));
  const [who, setWho] = useState(""); const [storePick, setStorePick] = useState("");
  const mine = (scopes.data ?? []).filter((x) => x.staff_id === who);
  const rule = (kind: ManagerScope["kind"], value: string) => mine.find((x) => x.kind === kind && x.value === value);
  const setRule = async (kind: ManagerScope["kind"], value: string, effect: "allow" | "deny" | null) => {
    const r = rule(kind, value);
    try {
      if (!effect) { if (r) await removeScope.mutateAsync(r.id); }
      else await addScope.mutateAsync({ staff_id: who, kind, value, effect });
      toast(t("saved"), "ok");
    } catch (e) { toastErr(e); }
  };
  const row = (kind: ManagerScope["kind"], value: string, label: string) =>
    <ScopeRule key={`${kind}:${value}`} label={label} cur={rule(kind, value)?.effect ?? null} onSet={(e) => setRule(kind, value, e)} />;
  // the departments the technician works in: where they are assigned, or the one their built-in role belongs to
  const techDept = (s: { id: string; role: string }) => {
    const codes = new Set((zt.data ?? []).filter((x) => x.staff_id === s.id).map((x) => x.discipline as string));
    const mineDepts = (depts.data ?? []).filter((d) => (codes.size ? codes.has(d.code) : d.builtin_role === s.role));
    return mineDepts.map((d) => (lang === "ar" ? d.name_ar : d.name_en)).join(lang === "ar" ? "، " : ", ") || t(`role_${s.role}` as TKey);
  };
  const need = [staff, scopes, zones, stores, depts, zt];
  const failed = need.find((x) => x.error);
  if (failed) return <ErrorBox error={failed.error} onRetry={() => need.forEach((x) => { if (x.error) void x.refetch(); })} />;
  if (need.some((x) => x.isLoading)) return <Loading />;
  return (
    <div style={{ display: "grid", gap: 10, marginTop: 14 }} data-testid="scope-editor">
      {managers.length === 0 ? <Empty text={t("noManagers")} /> : (
        <>
          <Field label={t("chooseManager")}>
            <select className="input" value={who} onChange={(e) => setWho(e.target.value)} data-testid="scope-manager">
              <option value="">—</option>
              {managers.map((m) => <option key={m.id} value={m.id}>{m.full_name}{m.active ? "" : ` (${t("inactive")})`}</option>)}
            </select>
          </Field>
          {who && (
            <>
              <div className="q" style={{ margin: 0 }}>{t("scopeDisciplines")}</div>
              <div className="rowlist">
                {unitDepts(depts.data).map((d) => row("discipline", d.code, lang === "ar" ? d.name_ar : d.name_en))}
              </div>
              <div className="q" style={{ margin: 0 }}>{t("scopeZones")}</div>
              <div className="rowlist">
                {row("zone", "*", t("allZones"))}
                {(zones.data ?? []).map((z) => row("zone", z.id, `${lang === "ar" ? z.name_ar : z.name_en} (${z.code})`))}
              </div>
              <div className="q" style={{ margin: 0 }}>{t("scopeStores")}</div>
              <div className="rowlist">
                {mine.filter((x) => x.kind === "store").map((x) => row("store", x.value, `${stores.data?.find((s) => s.store_code === x.value)?.name ?? x.value} (${x.value})`))}
              </div>
              <div className="q" style={{ margin: 0 }}>{t("scopeTechs")}</div>
              <p className="code" style={{ margin: 0 }}>{t("scopeTechsHint")}</p>
              <div className="rowlist" data-testid="scope-techs">
                {techs.length === 0 ? <Empty text={t("noScopeTechs")} /> : techs.map((s) => row("tech", s.id, `${s.full_name} · ${techDept(s)}${s.active ? "" : ` (${t("inactive")})`}`))}
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <select className="input" style={{ flex: 1, minWidth: 180 }} value={storePick} onChange={(e) => setStorePick(e.target.value)} aria-label={t("addStoreRule")}>
                  <option value="">—</option>
                  {(stores.data ?? []).filter((s) => !rule("store", s.store_code)).map((s) => <option key={s.store_code} value={s.store_code}>{s.name} ({s.store_code})</option>)}
                </select>
                <button className="btn" disabled={!storePick} onClick={() => { setRule("store", storePick, "allow"); setStorePick(""); }}>{t("addStoreRule")}</button>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

/* ── departments (the app-wide department filter reads this list) ── */
function DepartmentsCard() {
  const { t, lang } = useI18n(); const d = useDepartments(); const inv = useInvalidate(); const toast = useToast(); const toastErr = useErrorToast();
  const { ask, node } = useConfirm();
  const [nf, setNf] = useState({ code: "", name_ar: "", name_en: "" }); const [open, setOpen] = useState<string | null>(null);
  const codeOk = /^[a-z][a-z0-9_]{1,29}$/.test(nf.code);
  const run = async (p: PromiseLike<{ error: unknown }>) => { const { error } = await p; if (error) { toastErr(error); return false; } await inv("departments"); toast(t("saved"), "ok"); return true; };
  const add = async () => { if (await run(supabase.from("departments").insert({ ...nf, sort: 100 }))) setNf({ code: "", name_ar: "", name_en: "" }); };
  const remove = async (x: Department) => { if (await ask(`${t("deleteConfirm")} ${lang === "ar" ? x.name_ar : x.name_en}${qm(lang)}`, true)) await run(supabase.from("departments").delete().eq("code", x.code)); };
  const setActive = async (x: Department, on: boolean) => {
    if (!on && !(await ask(`${t("pol_deptOff")} ${lang === "ar" ? x.name_ar : x.name_en}${qm(lang)} ${t("pol_deptOffEffect")}`, true))) return;
    await run(supabase.from("departments").update({ active: on }).eq("code", x.code));
  };
  return (
    <section className="card glass" data-testid="sec-departments">
      <h3 className="ttl">{t("departments")}</h3>
      <p className="code" style={{ marginTop: 0 }}>{t("departmentsHint")}</p>
      {d.isLoading ? <Loading /> : d.error ? <ErrorBox error={d.error} onRetry={() => d.refetch()} /> : (
        <div className="rowlist">
          {(d.data ?? []).map((x) => (
            <div key={x.code} className="rowitem dept-row" data-testid={`dept-${x.code}`}>
              <span className="dept-main">
                <span className="dept-name"><Icon name={x.icon} size={16} /><b>{lang === "ar" ? x.name_ar : x.name_en}</b>
                  {x.builtin && <span className="pill p-none">{t("builtinDept")}</span>}</span>
                <span className="code">{x.code} · {t(`src_${x.source}` as TKey)}</span>
              </span>
              <span className="dept-acts">
                <label className="check" style={{ margin: 0 }}><input type="checkbox" checked={x.active} onChange={(e) => setActive(x, e.target.checked)} aria-label={`${t("active")}: ${x.code}`} />{t("active")}</label>
                {x.source !== "fire" && <button className="btn sm" onClick={() => setOpen(open === x.code ? null : x.code)} aria-expanded={open === x.code} data-testid={`dept-settings-${x.code}`}>
                  <Icon name="settings" size={14} />{t(open === x.code ? "dept_close" : "dept_open")}</button>}
                {!x.builtin && <button className="iconbtn" onClick={() => remove(x)} aria-label={`${t("delete")}: ${x.code}`}><Icon name="x" size={14} /></button>}
              </span>
              {open === x.code && <DeptSettings d={x} onSaved={() => setOpen(null)} />}
            </div>
          ))}
        </div>
      )}
      <div className="g3" style={{ marginTop: 10 }}>
        <Field label={t("deptCode")} error={nf.code && !codeOk ? "a-z, 0-9, _" : undefined}><input className="input" dir="ltr" value={nf.code} onChange={(e) => setNf({ ...nf, code: e.target.value.trim().toLowerCase() })} data-testid="dept-code" /></Field>
        <Field label={t("deptNameAr")}><input className="input" maxLength={60} value={nf.name_ar} onChange={(e) => setNf({ ...nf, name_ar: e.target.value })} data-testid="dept-ar" /></Field>
        <Field label={t("deptNameEn")}><input className="input" dir="ltr" maxLength={60} value={nf.name_en} onChange={(e) => setNf({ ...nf, name_en: e.target.value })} data-testid="dept-en" /></Field>
      </div>
      <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 8 }}>
        <button className="btn pri" disabled={!codeOk || !nf.name_ar.trim() || !nf.name_en.trim()} onClick={add} data-testid="dept-add"><Icon name="plus" size={16} />{t("deptAdd")}</button>
      </div>
      {node}
    </section>
  );
}

const DEPT_ICONS = ["fridge", "ac", "bolt", "flame", "wrench", "settings", "equipment", "stores", "camera", "bell", "cloud", "key", "qr", "sun", "inspections", "issues"];
/** The name, icon, order and behaviour settings of one department (behaviour: migration 34): admin only (RLS); the database checks every value again. */
function DeptSettings({ d, onSaved }: { d: Department; onSaved: () => void }) {
  const { t, nf } = useI18n(); const inv = useInvalidate(); const toast = useToast(); const toastErr = useErrorToast();
  const [b, setB] = useState({ name_ar: d.name_ar, name_en: d.name_en, icon: d.icon, sort: String(d.sort) });
  const basics = { name_ar: b.name_ar.trim(), name_en: b.name_en.trim(), icon: b.icon, sort: Number(b.sort) };
  const sortOk = b.sort.trim() !== "" && Number.isInteger(basics.sort) && basics.sort >= 0 && basics.sort <= 9999;
  const basicsOk = !!basics.name_ar && !!basics.name_en && sortOk;
  const [f, setF] = useState({ unit_check: d.unit_check, weekly_target: d.weekly_target, fault_prefix: d.fault_prefix ?? "", zone_techs: d.zone_techs,
    zone_tech_limit: d.zone_tech_limit == null ? "" : String(d.zone_tech_limit), notify_name_ar: d.notify_name_ar ?? "" });
  const [busy, setBusy] = useState(false);
  const prefixOk = f.fault_prefix === "" || /^[A-Z]{2,5}$/.test(f.fault_prefix);
  const lim = f.zone_tech_limit === "" ? null : Number(f.zone_tech_limit);
  const limitOk = lim === null || (Number.isInteger(lim) && lim >= 1 && lim <= 50);
  const nameOk = f.notify_name_ar.trim().length <= 30;
  const units = d.source === "assets";
  const save = async () => {
    setBusy(true);
    const renamed = Object.fromEntries(Object.entries(basics).filter(([k, v]) => v !== d[k as keyof typeof basics]));
    const { error } = await supabase.from("departments").update(!d.configurable ? renamed : { ...renamed,
      unit_check: f.unit_check, weekly_target: f.weekly_target, fault_prefix: f.fault_prefix || null, zone_techs: f.zone_techs,
      zone_tech_limit: lim, notify_name_ar: f.notify_name_ar.trim() || null,
    }).eq("code", d.code);
    setBusy(false);
    if (error) { toastErr(error); return; }
    await inv("departments", "maint-due", "maint-dashboard", "weekly", "zone-techs"); toast(t("saved"), "ok"); onSaved();
  };
  const about = (
    <>
      <div className="g3">
        <Field label={t("deptNameAr")} error={basics.name_ar ? undefined : t("required")}><input className="input" maxLength={60} value={b.name_ar} onChange={(e) => setB({ ...b, name_ar: e.target.value })} data-testid="dept-edit-ar" /></Field>
        <Field label={t("deptNameEn")} error={basics.name_en ? undefined : t("required")}><input className="input" dir="ltr" maxLength={60} value={b.name_en} onChange={(e) => setB({ ...b, name_en: e.target.value })} data-testid="dept-edit-en" /></Field>
        <Field label={t("cat_sort")} hint={t("pol_sortHint")} error={sortOk ? undefined : "0–9999"}><input className="input num" type="number" min={0} max={9999} value={b.sort} onChange={(e) => setB({ ...b, sort: e.target.value })} data-testid="dept-edit-sort" /></Field>
      </div>
      <div className="q" style={{ margin: 0 }}>{t("icon")}</div>
      <div className="chips" role="radiogroup" aria-label={t("icon")} data-testid="dept-edit-icon">
        {[...new Set([d.icon, ...DEPT_ICONS])].map((x, i) => (
          <button key={x} type="button" role="radio" className="chip" aria-checked={b.icon === x} aria-pressed={b.icon === x} aria-label={`${t("icon")} ${nf(i + 1)}`} onClick={() => setB({ ...b, icon: x })}><Icon name={x} size={18} /></button>
        ))}
      </div>
    </>
  );
  if (!d.configurable) return (
    <div className="dept-form" data-testid={`dept-form-${d.code}`}>
      {about}
      <p className="code" style={{ margin: 0 }}>{t("dept_needsMigration")}</p>
      <div style={{ display: "flex", justifyContent: "flex-end" }}><button className="btn pri" disabled={busy || !basicsOk} onClick={save} data-testid="dept-basics-save"><Icon name="check" size={16} />{t("save")}</button></div>
    </div>
  );
  return (
    <div className="dept-form" data-testid={`dept-form-${d.code}`}>
      {about}
      <p className="code" style={{ margin: 0 }}>{t("dept_settingsHint")}</p>
      <div className="g2">
        <Field label={t("dept_unitCheck")} hint={t("dept_unitCheckHint")}>
          <select className="input" value={f.unit_check} onChange={(e) => setF({ ...f, unit_check: e.target.value as UnitCheck })} data-testid="dept-unit-check">
            {(["weekly_audit", "periodic", "both", "none"] as const).map((u) => <option key={u} value={u}>{t(`uc_${u}` as TKey)}</option>)}
          </select>
        </Field>
        <Field label={t("dept_faultPrefix")} hint={t("dept_faultPrefixHint")} error={prefixOk ? undefined : "A–Z (2–5)"}>
          <input className="input" dir="ltr" maxLength={5} value={f.fault_prefix} onChange={(e) => setF({ ...f, fault_prefix: e.target.value.trim().toUpperCase() })} data-testid="dept-prefix" />
        </Field>
        <Field label={t("dept_notifyName")} hint={t("dept_notifyNameHint")} error={nameOk ? undefined : "≤ 30"}>
          <input className="input" value={f.notify_name_ar} onChange={(e) => setF({ ...f, notify_name_ar: e.target.value })} data-testid="dept-notify" />
        </Field>
        <Field label={t("dept_zoneLimit")} hint={t("dept_zoneLimitHint")} error={limitOk ? undefined : "1–50"}>
          <input className="input num" type="number" min={1} max={50} inputMode="numeric" disabled={!f.zone_techs} value={f.zone_tech_limit}
            onChange={(e) => setF({ ...f, zone_tech_limit: e.target.value })} data-testid="dept-zone-limit" />
        </Field>
      </div>
      <label className="check" style={{ margin: 0 }}><input type="checkbox" checked={f.weekly_target} onChange={(e) => setF({ ...f, weekly_target: e.target.checked })} data-testid="dept-weekly" />{t("dept_weeklyTarget")}</label>
      <label className="check" style={{ margin: 0 }} title={units ? undefined : t("dept_zoneTechsHint")}>
        <input type="checkbox" checked={f.zone_techs} disabled={!units && !d.zone_techs} onChange={(e) => setF({ ...f, zone_techs: e.target.checked })} data-testid="dept-zone-techs" />{t("dept_zoneTechs")}
      </label>
      <div className="code">{t("dept_builtinRole")}: {d.builtin_role ? t(`role_${d.builtin_role}` as TKey) : t("dept_noBuiltinRole")}</div>
      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <button className="btn pri" disabled={busy || !basicsOk || !prefixOk || !limitOk || !nameOk} onClick={save} data-testid="dept-save"><Icon name="check" size={16} />{t("save")}</button>
      </div>
    </div>
  );
}

/** Maintenance plans on their own, for someone given "maintenance.plans" (Settings → Users & access); the rest of the
    maintenance settings stays with the main admin. The database checks each plan's type against their scope. */
export function PlansPage() {
  const { t } = useI18n();
  return <Shell title={t("secPlans")}><div style={{ maxWidth: 980 }}><PlansCard /></div></Shell>;
}
