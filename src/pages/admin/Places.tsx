import { useMemo } from "react";
import { TypeName } from "../../components/TypeName";
import { Link, useParams } from "react-router-dom";
import { Shell } from "../../components/Shell";
import { Crumbs } from "../../components/Crumbs";
import { Empty, ErrorBox, Loading, StatusPill } from "../../components/ui";
import { Icon } from "../../components/icons";
import { useStaff, useStoreStatus, useZones } from "../../lib/api";
import { useAssets, useDue, useFaults, useZoneTechs } from "../../lib/maint";
import { useI18n } from "../../lib/i18n";
import { DuePill } from "../maint/AssetHistory";
import { useDeptInfo } from "../../lib/filters";
import { FaultStatusPill, useWhen } from "../maint/Faults";

/** Branch detail (admin): fire-safety status, refrigeration/AC units with due status, faults, people — every item links further. */
export function BranchPage() {
  const { code } = useParams();
  const { t, nf, lang } = useI18n();
  const ss = useStoreStatus(); const zones = useZones(); const staff = useStaff(); const zt = useZoneTechs();
  const assets = useAssets(code); const due = useDue(null); const faults = useFaults({ store: code, status: "active" });
  const when = useWhen();
  const st = ss.data?.find((s) => s.store_code === code);
  const zone = zones.data?.find((z) => z.id === st?.zone_id);
  const dueOf = useMemo(() => new Map((due.data ?? []).map((d) => [d.asset_id, d])), [due.data]);
  const name = (id: string | null) => staff.data?.find((s) => s.id === id)?.full_name ?? "—";
  const techs = (d: string) => (zt.data ?? []).filter((x) => x.zone_id === st?.zone_id && x.discipline === d).map((x) => name(x.staff_id));
  const dinfo = useDeptInfo();
  const techDepts = dinfo.all.filter((x) => x.zone_techs || (zt.data ?? []).some((a) => a.discipline === x.code));
  const techTitle = (c: string) => (c === "refrigeration" ? t("refrigerationTechs") : c === "ac" ? t("acTechs") : `${t("zoneTechsOf")} ${dinfo.name(c, lang)}`);
  const manager = staff.data?.filter((s) => s.role === "branch_manager" && s.branch_code === code && s.active).map((s) => s.full_name) ?? [];
  if (ss.isLoading || assets.isLoading) return <Shell title={code ?? ""}><Loading /></Shell>;
  if (ss.error || !st) return <Shell title={code ?? ""}><ErrorBox error={ss.error ?? new Error("STORE_NOT_FOUND")} /></Shell>;
  const units = (assets.data ?? []).filter((a) => a.active);

  return (
    <Shell title={`${st.name} · ${st.store_code}`} actions={<Link className="btn" to={`/admin/labels?store=${st.store_code}`}><Icon name="report" size={16} />{t("labels")}</Link>}>
      <Crumbs items={[{ to: "/admin", label: t("dashboard") }, ...(zone ? [{ to: `/admin/zone/${zone.id}`, label: zone.code }] : []), { label: st.store_code }]} />
      <div className="grid" style={{ maxWidth: 960 }}>
        <section className="card glass" style={{ padding: 16, display: "grid", gap: 8 }} data-testid="branch-fire">
          <h3 style={{ margin: 0, display: "flex", gap: 8, alignItems: "center" }}><Icon name="flame" size={18} />{t("disc_fire")} <StatusPill s={st.status} /></h3>
          <div className="code">{t("tech")}: {name(st.assigned_tech_id)} · {t("lastInspection")}: {st.last_date ?? "—"}{st.last_code ? ` (${st.last_code})` : ""}</div>
          <div className="chips">
            <Link className="chip" to={`/admin/inspections?store=${st.store_code}`}>{t("inspections")}</Link>
            <Link className="chip" to={`/admin/issues?store=${st.store_code}`}>{t("openIssues")}: <b className="num">{nf(st.open_issues)}</b></Link>
          </div>
        </section>
        <section className="card glass" style={{ padding: 16, display: "grid", gap: 8 }} data-testid="branch-units">
          <h3 style={{ margin: 0, display: "flex", gap: 8, alignItems: "center" }}><Icon name="fridge" size={18} />{t("maintEquipment")} <span className="code num">({nf(units.length)})</span></h3>
          <div className="code">{techDepts.map((x) => <span key={x.code}>{techTitle(x.code)}: {techs(x.code).join("، ") || t("noTechs")} · </span>)}{t("role_branch_manager")}: {manager.join("، ") || "—"}</div>
          {units.length === 0 ? <Empty text={t("noEquipment")} /> : (
            <div className="rowlist">
              {units.map((a) => {
                const d = dueOf.get(a.id); const open = (faults.data ?? []).filter((f) => f.asset_id === a.id).length;
                return (
                  <Link key={a.id} to={`/asset/${a.id}`} className="rowitem" style={{ alignItems: "center" }}>
                    <span><Icon name={dinfo.icon(a.category)} size={14} /> <b className="num">{a.label}</b> <span className="muted"><TypeName code={a.type_code} /></span></span>
                    <span style={{ display: "flex", gap: 6 }}>{open > 0 && <span className="pill p-bad num">{nf(open)} {t("is_open")}</span>}{d && <DuePill s={d.status} />}</span>
                  </Link>
                );
              })}
            </div>
          )}
          <Link className="btn" style={{ justifySelf: "start" }} to={`/admin/assets?store=${st.store_code}`}>{t("edit")} — {t("maintEquipment")}</Link>
        </section>
        <section className="card glass" style={{ padding: 16 }} data-testid="branch-faults">
          <h3 style={{ marginTop: 0 }}>{t("fridgeFaults")} — {t("activeFaults")}</h3>
          {!faults.data?.length ? <Empty text={t("noFaults")} /> : (
            <div className="rowlist">
              {faults.data.map((f) => (
                <Link key={f.id} to={`/faults/${f.id}`} className="rowitem"><span><b className="num">{f.asset_label}</b> · {f.description}<br /><span className="code">{when(f.reported_at)}</span></span><FaultStatusPill s={f.status} /></Link>
              ))}
            </div>
          )}
          <Link className="btn" style={{ marginTop: 8 }} to={`/faults?store=${st.store_code}&status=all`}>{t("faultHistory")}</Link>
        </section>
        {zone && <p className="code">{t("zone")}: <Link to={`/admin/zone/${zone.id}`}>{lang === "ar" ? zone.name_ar : zone.name_en} ({zone.code})</Link></p>}
      </div>
    </Shell>
  );
}

/** Zone detail (admin): branches, technicians of every discipline, open faults per branch. */
export function ZonePage() {
  const { id } = useParams();
  const { t, nf, lang } = useI18n();
  const zones = useZones(); const ss = useStoreStatus(); const staff = useStaff(); const zt = useZoneTechs();
  const faults = useFaults({ zone: id, status: "active" }); const assets = useAssets(null); const dinfo = useDeptInfo();
  const z = zones.data?.find((x) => x.id === id);
  if (zones.isLoading || ss.isLoading) return <Shell title={t("zone")}><Loading /></Shell>;
  if (!z) return <Shell title={t("zone")}><ErrorBox error={zones.error ?? new Error("ZONE_NOT_FOUND")} /></Shell>;
  const stores = (ss.data ?? []).filter((s) => s.zone_id === z.id && s.active);
  const people = [
    ...(staff.data ?? []).filter((s) => s.role === "technician" && s.zone_id === z.id && s.active).map((s) => ({ s, d: "fire" })),
    ...(zt.data ?? []).filter((x) => x.zone_id === z.id).map((x) => ({ s: staff.data?.find((s) => s.id === x.staff_id), d: x.discipline })),
  ].filter((p) => p.s);
  const openAt = (code: string) => (faults.data ?? []).filter((f) => f.store_code === code).length;
  const unitsAt = (code: string) => (assets.data ?? []).filter((a) => a.store_code === code && a.active).length;
  return (
    <Shell title={`${lang === "ar" ? z.name_ar : z.name_en} · ${z.code}`}>
      <Crumbs items={[{ to: "/admin", label: t("dashboard") }, { label: z.code }]} />
      <div className="grid" style={{ maxWidth: 960 }}>
        <section className="card glass" style={{ padding: 16 }} data-testid="zone-people">
          <h3 style={{ marginTop: 0 }}>{t("staff")}</h3>
          <div className="chips">
            {people.map((p) => (
              <Link key={`${p.s!.id}-${p.d}`} className="chip" to={p.d === "fire" ? `/admin/inspections?tech=${p.s!.id}` : `/admin/weekly`}>
                <Icon name={p.d === "fire" ? "flame" : dinfo.icon(p.d)} size={14} /> {p.s!.full_name}
              </Link>
            ))}
            <Link className="chip" to="/admin/assets?tab=techs">{t("addTech")}</Link>
          </div>
        </section>
        <section className="card glass" style={{ padding: 16 }} data-testid="zone-branches">
          <h3 style={{ marginTop: 0 }}>{t("stores")} <span className="code num">({nf(stores.length)})</span></h3>
          {stores.length === 0 ? <Empty /> : (
            <div className="rowlist">
              {stores.map((s) => (
                <Link key={s.store_code} to={`/admin/branch/${s.store_code}`} className="rowitem" style={{ alignItems: "center" }}>
                  <span><b>{s.name}</b> <span className="code num">{s.store_code}</span><br /><span className="code num">{nf(unitsAt(s.store_code))} {t("unitsCount")}</span></span>
                  <span style={{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
                    {openAt(s.store_code) > 0 && <span className="pill p-bad num"><Icon name="fridge" size={12} /> {nf(openAt(s.store_code))}</span>}
                    <StatusPill s={s.status} />
                  </span>
                </Link>
              ))}
            </div>
          )}
        </section>
        <Link className="btn" style={{ justifySelf: "start" }} to={`/faults?zone=${z.id}&status=all`}>{t("fridgeFaults")}</Link>
      </div>
    </Shell>
  );
}
