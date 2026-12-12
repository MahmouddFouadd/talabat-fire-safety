import { useMemo } from "react";
import { Link } from "react-router-dom";
import { Shell } from "../../components/Shell";
import { Empty, ErrorBox, Loading } from "../../components/ui";
import { Icon } from "../../components/icons";
import { useStores, useZones } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useAssets, useDue, useWeekly, useZoneTechs } from "../../lib/maint";
import { Progress } from "../admin/Weekly";
import { useI18n, type TKey } from "../../lib/i18n";
import type { Asset } from "../../lib/types";

/** Home of the maintenance roles: the branches they serve and the registered equipment there. */
export default function MaintHome() {
  const { t, lang, nf } = useI18n();
  const { staff } = useAuth();
  const role = staff?.role;
  const stores = useStores(); const assets = useAssets(null); const zones = useZones(); const zt = useZoneTechs();
  const category = role === "ac_tech" ? "ac" : role === "refrigeration_tech" ? "refrigeration" : null;
  const myZones = useMemo(() => (zt.data ?? []).filter((x) => x.staff_id === staff?.id).map((x) => zones.data?.find((z) => z.id === x.zone_id)).filter(Boolean),
    [zt.data, zones.data, staff?.id]);
  const byStore = useMemo(() => {
    const m = new Map<string, Asset[]>();
    (assets.data ?? []).filter((a) => a.active && (!category || a.category === category)).forEach((a) => m.set(a.store_code, [...(m.get(a.store_code) ?? []), a]));
    return m;
  }, [assets.data, category]);
  const title = role === "branch_manager" ? t("myBranch") : t("myZone");
  const tech = role === "refrigeration_tech" || role === "ac_tech";
  const due = useDue(tech ? category : null);
  const weekly = useWeekly(null);
  const dueOf = useMemo(() => new Map((due.data ?? []).map((d) => [d.asset_id, d])), [due.data]);
  const counts = useMemo(() => {
    const c = { overdue: 0, due: 0 };
    (due.data ?? []).forEach((d) => { if (d.status === "overdue") c.overdue += 1; else if (d.status === "due") c.due += 1; });
    return c;
  }, [due.data]);

  if (stores.isLoading || assets.isLoading || zt.isLoading) return <Shell title={title}><Loading /></Shell>;
  const err = stores.error ?? assets.error ?? zt.error;
  if (err) return <Shell title={title}><ErrorBox error={err} /></Shell>;
  if (role === "branch_manager" && !staff?.branch_code) return <Shell title={title}><div className="banner warn">{t("noBranch")}</div></Shell>;
  if (role !== "branch_manager" && myZones.length === 0) return <Shell title={title}><div className="banner warn">{t("noAssignment")}</div></Shell>;

  return (
    <Shell title={title} actions={role === "branch_manager" ? <Link className="btn pri" to="/faults/new" data-testid="home-report"><Icon name="bell" size={16} />{t("reportFault")}</Link> : undefined}>
      {tech && weekly.data?.rows.map((r) => (
        <section key={r.discipline} className="card glass" style={{ padding: 14, marginBottom: 12 }} data-testid="my-week">
          <div className="q" style={{ margin: "0 0 6px" }}>{t("myWeek")} <span className="code num">({weekly.data!.week_start} → {weekly.data!.week_end})</span></div>
          <Progress r={r} mine />
        </section>
      ))}
      {tech && (counts.overdue > 0 || counts.due > 0) && (
        <div className={`banner ${counts.overdue ? "bad" : "warn"}`} data-testid="due-summary">
          {counts.overdue > 0 && <span>{t("due_overdue")}: <b className="num">{nf(counts.overdue)}</b></span>}
          {counts.due > 0 && <span>{t("due_due")}: <b className="num">{nf(counts.due)}</b></span>}
        </div>
      )}
      {role !== "branch_manager" && (
        <p className="muted" data-testid="my-zones">{t("assignedZones")}: {myZones.map((z) => (lang === "ar" ? z!.name_ar : z!.name_en)).join(" · ")}</p>
      )}
      {!stores.data?.length ? <Empty /> : (
        <div className="storelist" data-testid="maint-stores">
          {stores.data.filter((s) => s.active).map((s) => {
            const list = byStore.get(s.store_code) ?? [];
            return (
              <article key={s.store_code} className="sc">
                <h3 style={{ margin: 0 }}>{s.name}</h3>
                <div className="code num">{s.store_code} · {nf(list.length)} {t("unitsCount")}</div>
                {list.length === 0 ? <p className="muted" style={{ margin: 0 }}>{t("noEquipment")}</p> : (
                  <div className="chips">
                      {list.map((a) => {
                        const d = dueOf.get(a.id);
                        const st = d && d.status !== "no_plan" ? d.status : null;
                        const label = tech ? `${a.label} — ${t(a.category === "ac" ? "doPeriodic" : "doAudit")}${st ? ` (${t(`due_${st}` as TKey)})` : ""}` : `${a.label} — ${t("unitHistory")}`;
                        return (
                          <Link key={a.id} to={tech ? `/service/${a.id}` : `/asset/${a.id}`} className={`chip num ${st === "overdue" ? "due-bad" : st === "due" ? "due-warn" : ""}`}
                            title={label} aria-label={label} style={{ display: "inline-flex", gap: 4, alignItems: "center", textDecoration: "none" }}>
                            <Icon name={a.category === "ac" ? "ac" : "fridge"} size={14} />{a.label}
                          </Link>
                        );
                      })}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </Shell>
  );
}
