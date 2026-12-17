import { Link, useSearchParams } from "react-router-dom";
import { FilterBar } from "../../components/FilterBar";
import { unitDepts, useDepartments, useScope } from "../../lib/filters";
import { Shell } from "../../components/Shell";
import { Crumbs } from "../../components/Crumbs";
import { Empty, ErrorBox, Loading } from "../../components/ui";
import { useDue } from "../../lib/maint";
import { useI18n, type TKey } from "../../lib/i18n";
import type { DueStatus } from "../../lib/types";
import { DuePill } from "../maint/AssetHistory";

const STATUSES: DueStatus[] = ["overdue", "due", "ok", "unapproved", "no_plan"];

/** Admin: preventive-maintenance status per unit (from maintenance_due), filtered by ?category=&status=&zone= — the dashboard's due figures open here. */
export default function Due() {
  const { t, nf, df } = useI18n();
  const [sp, setSp] = useSearchParams();
  const depts = useDepartments();
  const scope = useScope(unitDepts(depts.data, true).map((d) => d.code));
  const category = scope.dept;
  const status = STATUSES.includes(sp.get("status") as DueStatus) ? (sp.get("status") as DueStatus) : null;
  const zone = scope.zone;
  const due = useDue(category);
  const set = (k: string, v: string | null) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); setSp(n, { replace: true }); };
  const rows = (due.data ?? []).filter((r) => (!status || r.status === status) && (!zone || r.zone_id === zone) && (!scope.store || r.store_code === scope.store))
    .sort((a, b) => STATUSES.indexOf(a.status) - STATUSES.indexOf(b.status) || (b.days_overdue ?? 0) - (a.days_overdue ?? 0) || a.store_code.localeCompare(b.store_code));
  return (
    <Shell title={t("w_maintDue")}>
      <Crumbs items={[{ to: zone ? `/admin?zone=${zone}` : "/admin", label: t("dashboard") }, { label: t("w_maintDue") }]} />
      <FilterBar sources={["assets"]} testId="due-filter" />
      <div className="segpills" role="group" aria-label={t("status")} style={{ marginBottom: 8 }}>
        <button aria-pressed={!status} onClick={() => set("status", null)}>{t("all")}</button>
        {STATUSES.map((s) => <button key={s} aria-pressed={status === s} onClick={() => set("status", s)}>{t(`due_${s}` as TKey)}</button>)}
      </div>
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
