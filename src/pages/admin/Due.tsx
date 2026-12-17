import { Link, useSearchParams } from "react-router-dom";
import { Shell } from "../../components/Shell";
import { Crumbs } from "../../components/Crumbs";
import { Empty, ErrorBox, Loading } from "../../components/ui";
import { useZones } from "../../lib/api";
import { useDue } from "../../lib/maint";
import { useI18n, type TKey } from "../../lib/i18n";
import type { DueStatus } from "../../lib/types";
import { DuePill } from "../maint/AssetHistory";

const STATUSES: DueStatus[] = ["overdue", "due", "ok", "unapproved", "no_plan"];

/** Admin: preventive-maintenance status per unit (from maintenance_due), filtered by ?category=&status=&zone= — the dashboard's due figures open here. */
export default function Due() {
  const { t, nf, df } = useI18n();
  const [sp, setSp] = useSearchParams();
  const category = sp.get("category") === "ac" ? "ac" : sp.get("category") === "refrigeration" ? "refrigeration" : null;
  const status = STATUSES.includes(sp.get("status") as DueStatus) ? (sp.get("status") as DueStatus) : null;
  const zone = sp.get("zone");
  const due = useDue(category); const zones = useZones();
  const set = (k: string, v: string | null) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); setSp(n, { replace: true }); };
  const rows = (due.data ?? []).filter((r) => (!status || r.status === status) && (!zone || r.zone_id === zone))
    .sort((a, b) => STATUSES.indexOf(a.status) - STATUSES.indexOf(b.status) || (b.days_overdue ?? 0) - (a.days_overdue ?? 0) || a.store_code.localeCompare(b.store_code));
  return (
    <Shell title={t("w_maintDue")}>
      <Crumbs items={[{ to: zone ? `/admin?zone=${zone}` : "/admin", label: t("dashboard") }, { label: t("w_maintDue") }]} />
      <div className="segpills" role="group" aria-label={t("type")} style={{ marginBottom: 8 }}>
        {([[null, "all"], ["refrigeration", "disc_refrigeration"], ["ac", "disc_ac"]] as const).map(([k, l]) => (
          <button key={l} aria-pressed={category === k} onClick={() => set("category", k)}>{t(l as TKey)}</button>
        ))}
      </div>
      <div className="segpills" role="group" aria-label={t("status")} style={{ marginBottom: 8 }}>
        <button aria-pressed={!status} onClick={() => set("status", null)}>{t("all")}</button>
        {STATUSES.map((s) => <button key={s} aria-pressed={status === s} onClick={() => set("status", s)}>{t(`due_${s}` as TKey)}</button>)}
      </div>
      <select className="input" style={{ width: "auto", marginBottom: 12 }} aria-label={t("zone")} value={zone ?? ""} onChange={(e) => set("zone", e.target.value || null)} data-testid="due-zone">
        <option value="">{t("allZones")}</option>
        {zones.data?.map((z) => <option key={z.id} value={z.id}>{z.code}</option>)}
      </select>
      {due.isLoading ? <Loading /> : due.error ? <ErrorBox error={due.error} onRetry={() => due.refetch()} /> : !rows.length ? <Empty /> : (
        <div className="rowlist" data-testid="due-list">
          <p className="code" style={{ margin: 0 }}>{nf(rows.length)} {t("unitsCount")}</p>
          {rows.map((r) => (
            <Link key={r.asset_id} to={`/asset/${r.asset_id}`} className="rowitem">
              <span><b className="num">{r.label}</b> · {r.store_name} <span className="code num">{r.store_code}</span><br />
                <span className="code">{t("lastService")}: {r.last_service ? df(r.last_service.slice(0, 10)) : "—"}{r.due_date ? ` · ${t("dueDate")}: ${df(r.due_date)}` : ""}</span></span>
              <DuePill s={r.status} />
            </Link>
          ))}
        </div>
      )}
    </Shell>
  );
}
