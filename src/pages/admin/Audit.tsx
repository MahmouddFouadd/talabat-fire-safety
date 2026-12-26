import { useSearchParams } from "react-router-dom";
import { Shell } from "../../components/Shell";
import { FilterBox } from "../../components/FilterBar";
import { Empty, ErrorBox, Loading, Pager } from "../../components/ui";
import { useAudit, useStaff, useStores } from "../../lib/api";
import { useI18n, type TKey } from "../../lib/i18n";

const ENTITIES = ["", "stores", "store_equipment", "store_items", "staff", "auth", "zones", "zone_technicians", "departments", "asset_types", "assets", "asset_transfers",
  "asset_faults", "asset_maintenance", "asset_audits", "checklist_audits", "audit_templates", "audit_template_items", "maintenance_plans", "asset_plan_overrides", "manager_scopes",
  "inspections", "issues", "equipment_types", "app_settings", "access_roles", "role_permissions", "role_scopes", "staff_roles", "staff_permissions", "staff_scopes",
  "teams", "team_members", "team_settings", "label_templates", "label_settings", "label_defaults", "label_type_defaults", "export"];
/** a value as a person reads it: no quotes, no "null", times without the T and microseconds */
const plain = (v: unknown): string => v === null || v === undefined || v === "" ? "—" : typeof v === "object" ? JSON.stringify(v)
  : String(v).replace(/^(\d{4}-\d\d-\d\d)T(\d\d:\d\d).*$/, "$1 $2");

export default function Audit() {
  const { t, df } = useI18n();
  // filters in the URL: the user list links here with ?actor=<staff id> ("activity")
  const [sp, setSp] = useSearchParams();
  const page = Number(sp.get("page") ?? 0) || 0; const entity = sp.get("entity") ?? ""; const actor = sp.get("actor") ?? ""; const store = sp.get("store") ?? "";
  const set = (k: string, v: string) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); if (k !== "page") n.delete("page"); setSp(n, { replace: true }); };
  const setPage = (p: number) => set("page", p ? String(p) : "");
  const a = useAudit(page, entity, actor, store); const staff = useStaff(); const stores = useStores();
  // "system" only when the row names nobody; a name that cannot be shown must not look like the system did it
  const who = (id: string | null) => !id ? t("au_system") : staff.data ? staff.data.find((s) => s.id === id)?.full_name ?? t("au_unknownUser") : staff.isLoading ? "…" : t("au_nameNotLoaded");
  const label = (k: string, raw: string) => { const x = t(k as TKey); return x === k ? raw : x; };   // unknown names stay as stored
  const entityName = (e: string) => label(`en_${e}`, e); const actionName = (a: string) => label(`act_${a.toLowerCase()}`, a);
  const summary = (d: unknown) => {
    if (!d || typeof d !== "object") return "";
    const o = d as Record<string, unknown>;
    return Object.entries(o).slice(0, 6).map(([k, v]) => {
      if (v && typeof v === "object" && "from" in (v as object)) { const x = v as { from: unknown; to: unknown }; return `${k}: ${plain(x.from)} → ${plain(x.to)}`; }
      return `${k}: ${v && typeof v === "object" ? "…" : plain(v)}`;
    }).join(" · ");
  };
  return (
    <Shell title={t("audit")}>
      <div className="filters">
        <FilterBox count={[entity, actor, store].filter(Boolean).length} onClear={() => setSp({}, { replace: true })} testId="audit-filter">
        <select className="input" value={entity} onChange={(e) => set("entity", e.target.value)} aria-label={t("entity")} data-testid="audit-entity">
          {ENTITIES.map((e) => <option key={e} value={e}>{e ? entityName(e) : `${t("entity")}: ${t("all")}`}</option>)}
        </select>
        <select className="input" value={actor} onChange={(e) => set("actor", e.target.value)} aria-label={t("actor")} data-testid="audit-actor">
          <option value="">{t("actor")}: {t("all")}</option>
          {staff.data?.map((s) => <option key={s.id} value={s.id}>{s.full_name}</option>)}
        </select>
        <select className="input" value={store} onChange={(e) => set("store", e.target.value)} aria-label={t("branch")} data-testid="audit-store">
          <option value="">{t("branch")}: {t("all")}</option>
          {stores.data?.map((s) => <option key={s.store_code} value={s.store_code}>{s.name} · {s.store_code}</option>)}
        </select>
        </FilterBox>
      </div>
      {staff.error && !staff.data && <ErrorBox error={staff.error} onRetry={() => staff.refetch()} />}
      {a.isLoading ? <Loading /> : a.error ? <ErrorBox error={a.error} onRetry={() => a.refetch()} /> : !a.data?.rows.length ? <Empty /> : (
        <div className="card glass" style={{ padding: "6px 16px" }}>
          <div className="tw"><table className="t cards fit">
            <thead><tr><th>{t("date")}</th><th>{t("actor")}</th><th>{t("action")}</th><th>{t("details")}</th></tr></thead>
            <tbody>{a.data.rows.map((r) => (
              <tr key={r.id}>
                <td className="num st code" style={{ whiteSpace: "nowrap" }}>{df(r.at, true)}</td>
                <td className="lead">{who(r.actor_staff)}</td>
                <td className="wide" style={{ minWidth: 230 }}><b>{actionName(r.action)}</b> · {entityName(r.entity)} <span className="code" style={{ overflowWrap: "anywhere" }}>{r.unit_label ? `${r.unit_label} · ` : ""}{r.store_code && r.store_code !== r.entity_id ? `${r.store_code} · ` : ""}{r.entity_id ?? ""}</span></td>
                <td className="wide" style={{ fontSize: 12, maxWidth: 420, minWidth: 180, overflowWrap: "break-word" }} dir="ltr">{summary(r.detail)}</td>
              </tr>))}</tbody>
          </table></div>
          <Pager page={page} count={a.data.count} size={50} onPage={setPage} />
        </div>
      )}
    </Shell>
  );
}
