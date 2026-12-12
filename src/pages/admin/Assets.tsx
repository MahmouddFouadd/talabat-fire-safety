import { useMemo, useState } from "react";
import { useSearchParams, Link } from "react-router-dom";
import { Shell } from "../../components/Shell";
import { Empty, ErrorBox, Field, Loading, Modal, useConfirm, useErrorToast, useToast } from "../../components/ui";
import { Icon } from "../../components/icons";
import { useStaff, useStores, useZones } from "../../lib/api";
import { useAssetMutations, useAssets, usePlanMutations, usePlans, useZoneTechMutations, useZoneTechs } from "../../lib/maint";
import { useI18n, type TKey } from "../../lib/i18n";
import { FRIDGE_MAX, FRIDGE_TYPES, zoneRfLimit, type Asset, type AssetCategory, type AssetType } from "../../lib/types";

/** Admin: register refrigeration / AC units per branch, and assign technicians to zones. */
export default function Assets() {
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "techs" ? "techs" : params.get("tab") === "plans" ? "plans" : "equipment";
  return (
    <Shell title={t("maintEquipment")}>
      <div className="segpills" role="tablist" style={{ marginBottom: 12 }}>
        <button role="tab" aria-selected={tab === "equipment"} aria-pressed={tab === "equipment"} onClick={() => setParams({ store: params.get("store") ?? "" })}><Icon name="fridge" size={18} />{t("maintEquipment")}</button>
        <button role="tab" aria-selected={tab === "techs"} aria-pressed={tab === "techs"} onClick={() => setParams({ tab: "techs" })}><Icon name="staff" size={18} />{t("zoneTechs")}</button>
        <button role="tab" aria-selected={tab === "plans"} aria-pressed={tab === "plans"} onClick={() => setParams({ tab: "plans" })}><Icon name="timeline" size={18} />{t("plans")}</button>
      </div>
      {tab === "equipment" ? <Registry /> : tab === "techs" ? <ZoneTechs /> : <Plans />}
    </Shell>
  );
}

function Registry() {
  const { t, nf } = useI18n();
  const [params, setParams] = useSearchParams();
  const stores = useStores(); const store = params.get("store") ?? "";
  const assets = useAssets(store || null); const all = useAssets(null);
  const m = useAssetMutations(); const toastErr = useErrorToast(); const toast = useToast();
  const [open, setOpen] = useState<Asset | null>(null);
  const [q, setQ] = useState("");
  const byKey = useMemo(() => new Map((assets.data ?? []).map((a) => [`${a.type_code}-${a.number}`, a])), [assets.data]);
  const acs = (assets.data ?? []).filter((a) => a.type_code === "AC");
  const counts = useMemo(() => {
    const c = new Map<string, number>(); (all.data ?? []).forEach((a) => c.set(a.store_code, (c.get(a.store_code) ?? 0) + 1)); return c;
  }, [all.data]);
  const storeList = (stores.data ?? []).filter((s) => !q || `${s.name} ${s.store_code}`.toLowerCase().includes(q.toLowerCase()));
  const cur = stores.data?.find((s) => s.store_code === store);

  async function add(type: AssetType, number: number) {
    try { await m.create.mutateAsync([{ store_code: store, type_code: type, number }]); toast(t("saved"), "ok"); } catch (e) { toastErr(e); }
  }

  if (stores.isLoading) return <Loading />;
  if (stores.error) return <ErrorBox error={stores.error} />;
  if (!cur) {
    return (
      <>
        <p className="muted">{t("chooseBranch")}</p>
        <input className="input" placeholder={t("search")} value={q} onChange={(e) => setQ(e.target.value)} style={{ marginBottom: 10 }} />
        <div className="pick-list" data-testid="branch-list">
          {storeList.map((s) => (
            <button key={s.store_code} className="pick-row" style={{ textAlign: "start" }} onClick={() => setParams({ store: s.store_code })}>
              <span style={{ minWidth: 0 }}><b>{s.name}</b> <span className="code num">{s.store_code}</span></span>
              <span className={`pill ${counts.get(s.store_code) ? "p-info" : "p-none"}`}>{nf(counts.get(s.store_code) ?? 0)} {t("unitsCount")}</span>
            </button>
          ))}
        </div>
      </>
    );
  }
  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
        <button className="btn" onClick={() => setParams({})}>{t("back")}</button>
        <h2 style={{ margin: 0 }}>{cur.name} <span className="code num">{cur.store_code}</span></h2>
      </div>
      <p className="code">{t("regHint")}</p>
      {assets.isLoading ? <Loading /> : assets.error ? <ErrorBox error={assets.error} /> : (
        <div style={{ display: "grid", gap: 12 }}>
          {FRIDGE_TYPES.map((type) => (
            <section key={type} className="card glass" style={{ padding: 14 }} data-testid={`reg-${type}`}>
              <h3 style={{ margin: "0 0 8px", display: "flex", gap: 8, alignItems: "center" }}><Icon name="fridge" size={18} />{t(`t_${type}` as TKey)} <span className="code">{type === "FRESH" ? "Fresh" : type}</span></h3>
              <div className="chips">
                {Array.from({ length: FRIDGE_MAX }, (_, i) => i + 1).map((n) => {
                  const a = byKey.get(`${type}-${n}`);
                  return (
                    <button key={n} type="button" className={`chip num ${a && !a.active ? "c-warn" : ""}`} aria-pressed={!!a} style={{ minWidth: 52 }}
                      aria-label={`${type}-${n} ${a ? t("registered") : t("notRegistered")}`} disabled={m.create.isPending}
                      onClick={() => (a ? setOpen(a) : add(type, n))}>{n}</button>
                  );
                })}
              </div>
            </section>
          ))}
          <section className="card glass" style={{ padding: 14 }} data-testid="reg-AC">
            <h3 style={{ margin: "0 0 8px", display: "flex", gap: 8, alignItems: "center" }}><Icon name="ac" size={18} />{t("acEquipment")}</h3>
            <div className="chips">
              {acs.map((a) => <button key={a.id} type="button" className={`chip num ${a.active ? "" : "c-warn"}`} aria-pressed onClick={() => setOpen(a)}>{a.label}</button>)}
              <button type="button" className="chip" disabled={m.create.isPending || acs.length >= 99}
                onClick={() => add("AC", Math.max(0, ...acs.map((a) => a.number)) + 1)}><Icon name="plus" size={14} /> {t("addAc")}</button>
            </div>
          </section>
        </div>
      )}
      {open && <AssetForm a={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function AssetForm({ a, onClose }: { a: Asset; onClose: () => void }) {
  const { t } = useI18n(); const stores = useStores(); const m = useAssetMutations();
  const toast = useToast(); const toastErr = useErrorToast(); const { ask, node } = useConfirm();
  const [f, setF] = useState({ store_code: a.store_code, active: a.active, notes: a.notes ?? "" });
  async function save() {
    try { await m.update.mutateAsync({ id: a.id, store_code: f.store_code, active: f.active, notes: f.notes.trim() || null }); toast(t("saved"), "ok"); onClose(); } catch (e) { toastErr(e); }
  }
  async function remove() {
    if (!(await ask(`${t("deleteConfirm")} ${a.label}؟`, true))) return;
    try { await m.remove.mutateAsync(a.id); toast(t("deleted"), "ok"); onClose(); } catch (e) { toastErr(e); }
  }
  return (
    <Modal title={`${a.label} — ${t(`t_${a.type_code}` as TKey)}`} onClose={onClose}
      footer={<>
        <button className="btn danger" style={{ marginInlineEnd: "auto" }} onClick={remove}>{t("delete")}</button>
        <button className="btn" onClick={onClose}>{t("cancel")}</button>
        <button className="btn pri" disabled={m.update.isPending} onClick={save}>{t("save")}</button></>}>
      <div style={{ display: "grid", gap: 12 }}>
        <Field label={t("moveToBranch")}>
          <select className="input" value={f.store_code} onChange={(e) => setF({ ...f, store_code: e.target.value })}>
            {stores.data?.map((s) => <option key={s.store_code} value={s.store_code}>{s.name} · {s.store_code}</option>)}
          </select>
        </Field>
        <Field label={t("notes")}><textarea className="input" maxLength={500} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        <label className="check"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />{t("active")}</label>
        <p className="code" style={{ margin: 0 }}>{t("assetHistoryKept")}</p>
        <Link className="btn" to={`/asset/${a.id}`} style={{ justifySelf: "start" }} data-testid="asset-history-link"><Icon name="timeline" size={16} />{t("unitHistory")}</Link>
      </div>
      {node}
    </Modal>
  );
}

function ZoneTechs() {
  const { t, lang, nf } = useI18n();
  const zones = useZones(); const staff = useStaff(); const zt = useZoneTechs(); const m = useZoneTechMutations();
  const toastErr = useErrorToast(); const toast = useToast();
  if (zones.isLoading || staff.isLoading || zt.isLoading) return <Loading />;
  if (zones.error || zt.error) return <ErrorBox error={zones.error ?? zt.error} />;
  if (!zones.data?.length) return <Empty />;
  const name = (id: string) => staff.data?.find((s) => s.id === id)?.full_name ?? "—";
  async function run(p: Promise<unknown>) { try { await p; toast(t("saved"), "ok"); } catch (e) { toastErr(e); } }
  const Group = ({ zoneId, d }: { zoneId: string; d: AssetCategory }) => {
    const lim = d === "refrigeration" ? zoneRfLimit(zones.data?.find((z) => z.id === zoneId)) : null;
    const cur = (zt.data ?? []).filter((x) => x.zone_id === zoneId && x.discipline === d);
    const role = d === "refrigeration" ? "refrigeration_tech" : "ac_tech";
    const options = (staff.data ?? []).filter((s) => s.active && s.role === role && !cur.some((c) => c.staff_id === s.id));
    const full = lim !== null && cur.length >= lim;
    return (
      <div style={{ marginTop: 8 }} data-testid={`zt-${d}`}>
        <div className="q" style={{ margin: "4px 0" }}>{t(d === "refrigeration" ? "refrigerationTechs" : "acTechs")}{d === "refrigeration" ? <span className="code num" data-testid="zt-limit"> ({lim === null ? t("noLimit") : `${t("maxShort")} ${nf(lim)}`})</span> : null}</div>
        <div className="chips">
          {cur.length === 0 && <span className="pill p-warn">{t("noTechs")}</span>}
          {cur.map((c) => (
            <span key={c.staff_id} className="pill p-info" style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>{name(c.staff_id)}
              <button className="iconbtn" style={{ width: 26, height: 26 }} aria-label={`${t("removeTech")} ${name(c.staff_id)}`}
                onClick={() => run(m.remove.mutateAsync({ zone_id: zoneId, staff_id: c.staff_id, discipline: d }))}><Icon name="x" size={14} /></button>
            </span>
          ))}
        </div>
        {full ? <p className="code" style={{ margin: "6px 0 0" }}>{t("zoneLimitReached")}</p> : (
          <select className="input" style={{ marginTop: 6 }} value="" aria-label={`${t("addTech")} — ${t(d === "refrigeration" ? "refrigerationTechs" : "acTechs")}`}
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
      {zones.data.filter((z) => z.active).map((z) => (
        <article key={z.id} className="sc" data-testid={`zone-${z.code}`}>
          <h3 style={{ margin: 0 }}>{lang === "ar" ? z.name_ar : z.name_en} <span className="code">{z.code}</span></h3>
          <Group zoneId={z.id} d="refrigeration" />
          <Group zoneId={z.id} d="ac" />
        </article>
      ))}
    </div>
  );
}

/** Preventive maintenance: how often each type must be audited (refrigeration) or serviced (AC). No defaults. */
function Plans() {
  const { t } = useI18n();
  const plans = usePlans(); const m = usePlanMutations();
  const toast = useToast(); const err = useErrorToast();
  const [edit, setEdit] = useState<Record<string, string>>({});
  if (plans.isLoading) return <Loading />;
  if (plans.error) return <ErrorBox error={plans.error} />;
  const cur = (ty: AssetType) => plans.data?.find((p) => p.type_code === ty);
  const save = async (ty: AssetType) => {
    const n = Number(edit[ty]);
    if (!Number.isInteger(n) || n < 1 || n > 366) return;
    try { await m.save.mutateAsync({ type_code: ty, interval_days: n, active: true }); toast(t("saved"), "ok"); setEdit((e) => ({ ...e, [ty]: "" })); } catch (e) { err(e); }
  };
  return (
    <div className="grid" style={{ maxWidth: 640 }} data-testid="plans">
      <p className="code" style={{ margin: 0 }}>{t("planHint")}</p>
      {([...FRIDGE_TYPES, "AC"] as AssetType[]).map((ty) => {
        const p = cur(ty);
        return (
          <div key={ty} className="rowitem" style={{ alignItems: "center" }} data-testid={`plan-${ty}`}>
            <span><b>{t(`t_${ty}` as TKey)}</b> <span className="code">{ty === "FRESH" ? "Fresh" : ty}</span><br />
              <span className="muted num">{p ? `${t("intervalDays")}: ${p.interval_days}` : t("noPlanSet")}</span></span>
            <span style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <input className="input num" style={{ width: 80 }} inputMode="numeric" aria-label={`${t("intervalDays")} — ${t(`t_${ty}` as TKey)}`}
                value={edit[ty] ?? ""} placeholder={p ? String(p.interval_days) : "—"} onChange={(e) => setEdit({ ...edit, [ty]: e.target.value.replace(/[^0-9]/g, "") })} />
              <button className="btn pri" disabled={!edit[ty] || m.save.isPending} onClick={() => save(ty)}>{t("save")}</button>
              {p && <button className="btn danger" disabled={m.remove.isPending} onClick={() => m.remove.mutate(ty)} aria-label={`${t("delete")} — ${t(`t_${ty}` as TKey)}`}>×</button>}
            </span>
          </div>
        );
      })}
    </div>
  );
}
