import { useSearchParams } from "react-router-dom";
import { Shell } from "../../components/Shell";
import { Empty, ErrorBox, Loading, Pager } from "../../components/ui";
import { useAudit, useStaff } from "../../lib/api";
import { useI18n } from "../../lib/i18n";

const ENTITIES = ["", "stores", "store_equipment", "staff", "zones", "inspections", "issues", "app_settings", "equipment_types", "auth",
  "assets", "zone_technicians", "asset_faults", "asset_maintenance", "asset_audits", "maintenance_plans"];

export default function Audit() {
  const { t, df } = useI18n();
  // filters in the URL: the user list links here with ?actor=<staff id> ("activity")
  const [sp, setSp] = useSearchParams();
  const page = Number(sp.get("page") ?? 0) || 0; const entity = sp.get("entity") ?? ""; const actor = sp.get("actor") ?? "";
  const set = (k: string, v: string) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); if (k !== "page") n.delete("page"); setSp(n, { replace: true }); };
  const setPage = (p: number) => set("page", p ? String(p) : "");
  const a = useAudit(page, entity, actor); const staff = useStaff();
  const who = (id: string | null) => staff.data?.find((s) => s.id === id)?.full_name ?? "system";
  const summary = (d: unknown) => {
    if (!d || typeof d !== "object") return "";
    const o = d as Record<string, unknown>;
    return Object.entries(o).slice(0, 6).map(([k, v]) => {
      if (v && typeof v === "object" && "from" in (v as object)) { const x = v as { from: unknown; to: unknown }; return `${k}: ${JSON.stringify(x.from)} → ${JSON.stringify(x.to)}`; }
      return `${k}: ${typeof v === "object" ? "…" : String(v)}`;
    }).join(" · ");
  };
  return (
    <Shell title={t("audit")}>
      <div className="filters">
        <select className="input" value={entity} onChange={(e) => set("entity", e.target.value)} aria-label={t("entity")}>
          {ENTITIES.map((e) => <option key={e} value={e}>{e || `${t("entity")}: ${t("all")}`}</option>)}
        </select>
        <select className="input" value={actor} onChange={(e) => set("actor", e.target.value)} aria-label={t("actor")} data-testid="audit-actor">
          <option value="">{t("actor")}: {t("all")}</option>
          {staff.data?.map((s) => <option key={s.id} value={s.id}>{s.full_name}</option>)}
        </select>
      </div>
      {a.isLoading ? <Loading /> : a.error ? <ErrorBox error={a.error} /> : !a.data?.rows.length ? <Empty /> : (
        <div className="card glass" style={{ padding: "6px 16px" }}>
          <div className="tw"><table className="t cards">
            <thead><tr><th>{t("date")}</th><th>{t("actor")}</th><th>{t("action")}</th><th>{t("details")}</th></tr></thead>
            <tbody>{a.data.rows.map((r) => (
              <tr key={r.id}>
                <td className="num" style={{ whiteSpace: "nowrap" }}>{df(r.at, true)}</td>
                <td>{who(r.actor_staff)}</td>
                <td className="mh"><b>{r.action}</b> <span className="code">{r.entity} {r.entity_id ?? ""}</span></td>
                <td className="mh" style={{ fontSize: 12, maxWidth: 420, overflowWrap: "anywhere" }} dir="ltr">{summary(r.detail)}</td>
              </tr>))}</tbody>
          </table></div>
          <Pager page={page} count={a.data.count} size={50} onPage={setPage} />
        </div>
      )}
    </Shell>
  );
}
