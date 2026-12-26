import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { FilterBar } from "../../components/FilterBar";
import { unitDepts, useDepartments, useScope } from "../../lib/filters";
import { Shell } from "../../components/Shell";
import { Crumbs } from "../../components/Crumbs";
import { Empty, Loaded } from "../../components/ui";
import { useDue } from "../../lib/maint";
import { useI18n, type TKey } from "../../lib/i18n";
import type { DueStatus } from "../../lib/types";
import { DuePill } from "../maint/AssetHistory";
import { useWhen } from "../maint/Faults";
import { useAuth } from "../../lib/auth";

const PAGE = 100;
const STATUSES: DueStatus[] = ["overdue", "due", "ok", "unapproved", "no_plan"];

/** Admin: preventive-maintenance status per unit (from maintenance_due), filtered by ?category=&status=&zone= — the dashboard's due figures open here. */
export default function Due() {
  const { t, nf, df } = useI18n();
  const [sp, setSp] = useSearchParams(); const when = useWhen(); const role = useAuth().staff?.role;
  const [shown, setShown] = useState(PAGE);
  const depts = useDepartments();
  const scope = useScope(depts.isLoading ? undefined : unitDepts(depts.data, true).map((d) => d.code));
  const category = scope.dept;
  const status = STATUSES.includes(sp.get("status") as DueStatus) ? (sp.get("status") as DueStatus) : null;
  const zone = scope.zone;
  const due = useDue(category);
  const set = (k: string, v: string | null) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); setSp(n, { replace: true }); };
  const rows = (due.data ?? []).filter((r) => (!status || r.status === status) && (!zone || r.zone_id === zone) && (!scope.store || r.store_code === scope.store))
    .sort((a, b) => STATUSES.indexOf(a.status) - STATUSES.indexOf(b.status) || (b.days_overdue ?? 0) - (a.days_overdue ?? 0) || a.store_code.localeCompare(b.store_code));
  return (
    <Shell title={t("w_maintDue")}>
      <Crumbs items={[role === "admin" ? { to: zone ? `/admin?zone=${zone}` : "/admin", label: t("dashboard") } : { to: "/m", label: t(role === "maintenance_manager" ? "managerHome" : "ac_myWork") }, { label: t("w_maintDue") }]} />
      <FilterBar sources={["assets"]} testId="due-filter" moreCount={status ? 1 : 0} moreKeys={["status"]} />
      <div className="segpills" role="group" aria-label={t("status")} style={{ marginBottom: 8 }}>
        <button aria-pressed={!status} onClick={() => set("status", null)}>{t("all")}</button>
        {STATUSES.map((s) => <button key={s} aria-pressed={status === s} onClick={() => set("status", s)}>{t(`due_${s}` as TKey)}</button>)}
      </div>
      <Loaded of={[due]}>{() => !rows.length ? <Empty /> : (
        <div className="rowlist" data-testid="due-list">
          <p className="code" style={{ margin: 0 }}>{nf(rows.length)} {t("unitsCount")}</p>
          {rows.slice(0, shown).map((r) => (
            <Link key={r.asset_id} to={`/asset/${r.asset_id}`} className="rowitem one">
              <span className="rowhead"><span><b className="num">{r.label}</b> · {r.store_name} <span className="code num">{r.store_code}</span></span><DuePill s={r.status} /></span>
              <span><span className="code">{t("lastService")}: {when(r.last_service)}{r.due_date ? ` · ${t("dueDate")}: ${df(r.due_date)}` : ""}</span>
                {r.status === "overdue" && !!r.days_overdue && <b className="code" style={{ color: "var(--alarm)" }} data-testid="due-late"> · {nf(r.days_overdue)} {t("daysLate")}</b>}</span>
            </Link>
          ))}
          {rows.length > shown && <button className="btn" style={{ justifySelf: "center" }} onClick={() => setShown(shown + PAGE)} data-testid="due-more">{t("es_more")} ({nf(shown)} / {nf(rows.length)})</button>}
        </div>
      )}</Loaded>
    </Shell>
  );
}