import { Link, useParams } from "react-router-dom";
import { Shell } from "../../components/Shell";
import { Empty, ErrorBox, Loading } from "../../components/ui";
import { Icon } from "../../components/icons";
import { PhotoStrip } from "../../components/Photos";
import { useAuth } from "../../lib/auth";
import { useAssetHistory } from "../../lib/maint";
import { useI18n, type TKey } from "../../lib/i18n";
import { FaultStatusPill, useWhen } from "./Faults";

/** Permanent record of one unit: every fault, every repair / maintenance, with analytics. */
export default function AssetHistory() {
  const { id } = useParams();
  const { t, nf, lang } = useI18n();
  const { staff } = useAuth();
  const h = useAssetHistory(id);
  const when = useWhen();
  const title = t("unitHistory");
  if (h.isLoading) return <Shell title={title}><Loading /></Shell>;
  if (h.error || !h.data) return <Shell title={title}><ErrorBox error={h.error ?? new Error("ASSET_NOT_FOUND")} onRetry={() => h.refetch()} /></Shell>;
  const { asset: a, store, stats: s, faults, maintenance, technicians } = h.data;
  const num = (v: number | null, suffix: string) => (v === null || v === undefined ? "—" : `${nf(Number(v))} ${suffix}`);
  const fridge = a.category === "refrigeration";
  const repairsOf = (fid: string) => maintenance.filter((m) => m.fault_id === fid);

  return (
    <Shell title={`${a.label} · ${store?.name ?? a.store_code}`}
      actions={staff?.role === "branch_manager" && fridge && a.active ? <Link className="btn pri" to={`/faults/new?asset=${a.id}`}><Icon name="bell" size={16} />{t("reportFault")}</Link> : undefined}>
      <div className="grid" style={{ maxWidth: 900 }}>
        <section className="card glass" style={{ padding: 16, display: "grid", gap: 6 }}>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <Icon name={fridge ? "fridge" : "ac"} /><h2 style={{ margin: 0 }} className="num">{a.label}</h2>
            <span className="muted">{t(`t_${a.type_code}` as TKey)}</span>
            {!a.active && <span className="pill p-none">{t("inactive")}</span>}
          </div>
          <div className="muted">{store?.name} <span className="code num">{a.store_code}</span>{store?.zone_code && <> · {lang === "ar" ? store.zone_ar : store.zone_en} <span className="code">{store.zone_code}</span></>}</div>
          <div className="code">{t(fridge ? "refrigerationTechs" : "acTechs")}: {technicians.length ? technicians.join("، ") : t("noTechs")}</div>
        </section>

        <section className="stats" data-testid="history-stats">
          <div className="stat"><b className="num">{nf(s.faults)}</b><span>{t("hTotalFaults")}</span></div>
          <div className="stat"><b className="num" style={{ color: s.open ? "var(--alarm)" : undefined }}>{nf(s.open)}</b><span>{t("hOpen")}</span></div>
          <div className="stat"><b className="num">{nf(s.resolved)}</b><span>{t("hResolved")}</span></div>
          <div className="stat"><b className="num" style={{ color: s.repeats_30d ? "var(--caution-t)" : undefined }}>{nf(s.repeats_30d)}</b><span>{t("hRepeats")}</span></div>
          <div className="stat"><b className="num">{num(s.avg_days_between, t("days"))}</b><span>{t("hAvgBetween")}</span></div>
          <div className="stat"><b className="num">{num(s.avg_resolution_hours, t("hours"))}</b><span>{t("hAvgResolution")}</span></div>
          <div className="stat"><b className="num">{nf(s.repairs)}</b><span>{t("hRepairs")}</span></div>
          <div className="stat"><b className="num" style={{ fontSize: 14 }}>{when(s.last_fault_at)}</b><span>{t("hLastFault")}</span></div>
        </section>

        <section className="card glass" style={{ padding: 16 }}>
          <h3 style={{ marginTop: 0 }}>{t("faultHistory")}</h3>
          {faults.length === 0 ? <Empty text={t("noFaults")} /> : (
            <ol className="tl" data-testid="history-faults">
              {faults.map((f) => (
                <li key={f.id} className={`t-${f.status}`}>
                  <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                    <Link to={`/faults/${f.id}`}><b className="num">{f.code}</b></Link><FaultStatusPill s={f.status} />
                    <span className="code">{when(f.reported_at)}</span>
                  </div>
                  <div style={{ whiteSpace: "pre-wrap" }}>{f.description}</div>
                  <div className="code">{t("reportedBy")}: {f.reporter}{f.store_code !== a.store_code ? ` · ${f.store_code}` : ""}</div>
                  <PhotoStrip paths={f.photos} label={t("faultPhoto")} />
                  {repairsOf(f.id).map((m) => (
                    <div key={m.id} className="banner info" style={{ margin: "6px 0 0", display: "block" }}>
                      <b><Icon name="wrench" size={14} /> {t("repairBy")} {m.by}</b> · <span className="code">{when(m.at)}</span>
                      <div style={{ whiteSpace: "pre-wrap" }}>{m.notes}</div>
                      <PhotoStrip paths={m.photos} label={t("repairPhotos")} />
                    </div>
                  ))}
                  {f.status === "resolved" && <div className="code">{t("resolvedAt")}: {when(f.resolved_at)} — {f.resolution_notes}</div>}
                </li>
              ))}
            </ol>
          )}
        </section>

        {maintenance.some((m) => !m.fault_id) && (
          <section className="card glass" style={{ padding: 16 }}>
            <h3 style={{ marginTop: 0 }}>{t("maintHistory")}</h3>
            <ol className="tl" data-testid="history-maint">
              {maintenance.filter((m) => !m.fault_id).map((m) => (
                <li key={m.id} className="t-resolved">
                  <b>{t(m.kind === "periodic" ? "periodicMaint" : "addRepair")}</b> · <span className="code">{when(m.at)} · {m.by}</span>
                  {m.notes && <div style={{ whiteSpace: "pre-wrap" }}>{m.notes}</div>}
                  <PhotoStrip paths={m.photos} label={t("repairPhotos")} />
                </li>
              ))}
            </ol>
          </section>
        )}
      </div>
    </Shell>
  );
}
