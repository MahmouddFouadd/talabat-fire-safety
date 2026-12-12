import { useMemo } from "react";
import { Link } from "react-router-dom";
import { Shell } from "../../components/Shell";
import { Empty, ErrorBox, Loading } from "../../components/ui";
import { Icon } from "../../components/icons";
import { useStores, useZones } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useAssets, useZoneTechs } from "../../lib/maint";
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

  if (stores.isLoading || assets.isLoading || zt.isLoading) return <Shell title={title}><Loading /></Shell>;
  const err = stores.error ?? assets.error ?? zt.error;
  if (err) return <Shell title={title}><ErrorBox error={err} /></Shell>;
  if (role === "branch_manager" && !staff?.branch_code) return <Shell title={title}><div className="banner warn">{t("noBranch")}</div></Shell>;
  if (role !== "branch_manager" && myZones.length === 0) return <Shell title={title}><div className="banner warn">{t("noAssignment")}</div></Shell>;

  return (
    <Shell title={title} actions={role === "branch_manager" ? <Link className="btn pri" to="/faults/new" data-testid="home-report"><Icon name="bell" size={16} />{t("reportFault")}</Link> : undefined}>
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
                    {list.map((a) => (
                      <Link key={a.id} to={`/asset/${a.id}`} className="chip num" title={`${t(`t_${a.type_code}` as TKey)} — ${t("unitHistory")}`}
                        aria-label={`${a.label} — ${t("unitHistory")}`} style={{ display: "inline-flex", gap: 4, alignItems: "center", textDecoration: "none" }}>
                        <Icon name={a.category === "ac" ? "ac" : "fridge"} size={14} />{a.label}
                      </Link>
                    ))}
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
