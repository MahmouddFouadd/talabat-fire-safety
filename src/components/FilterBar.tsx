import type { ReactNode } from "react";
import { useI18n } from "../lib/i18n";
import { useAuth } from "../lib/auth";
import { useStores, useZones } from "../lib/api";
import { roleDiscipline } from "../lib/discipline";
import { useDepartments, useScope, type Department } from "../lib/filters";
import { Icon } from "./icons";

/** Which departments a page can filter by: the ones whose data lives where the page reads (fire module / units). */
export type DeptSource = "fire" | "assets";

/**
 * The one filter bar used across the app: department → zone → branch (→ unit, shown as a removable chip).
 * Values live in the URL (`dept`, `zone`, `store`, `asset`), so links from cards and reports open pre-filtered and
 * keep the filter. The branches come from the database already limited by the user's permissions (RLS) and the zones are
 * the ones of those branches (every user may read all zone names), so nobody can pick something outside their scope; the page passes the values to its server queries.
 * A department added in Settings appears here automatically when its data source matches the page.
 */
export function FilterBar({ sources = ["fire", "assets"], zone = true, store = true, extra, testId = "filterbar" }: {
  sources?: DeptSource[]; zone?: boolean; store?: boolean; extra?: ReactNode; testId?: string;
}) {
  const { t, lang } = useI18n(); const { staff } = useAuth();
  const depts = useDeptOptions(sources);
  const s = useScope(depts.map((d) => d.code));
  const zones = useZones(); const stores = useStores();
  const inScope = new Set((stores.data ?? []).map((x) => x.zone_id));
  const zoneList = (zones.data ?? []).filter((z) => staff?.role === "admin" || inScope.has(z.id) || z.id === s.zone);
  const locked = roleDiscipline(staff?.role) !== "all";                 // a technician works in one department only
  const branchList = (stores.data ?? []).filter((x) => x.active !== false && (!s.zone || x.zone_id === s.zone));
  const name = (d: Department) => (lang === "ar" ? d.name_ar : d.name_en);
  const showDept = !locked && depts.length > 1;
  const chip = (label: string, k: "dept" | "zone" | "store" | "asset") => (
    <button key={k} type="button" className="pill p-info" onClick={() => s.set(k, null)} data-testid={`${testId}-x-${k}`} aria-label={`${t("remove")}: ${label}`}>{label} ×</button>
  );
  return (
    <div className="filterbar" data-testid={testId} role="search" aria-label={t("filters")}>
      {showDept && (
        <div className="segpills" role="group" aria-label={t("dashSection")}>
          <button type="button" aria-pressed={!s.dept} onClick={() => s.set("dept", null)} data-testid={`${testId}-dept-all`}>{t("allDepts")}</button>
          {depts.map((d) => (
            <button type="button" key={d.code} aria-pressed={s.dept === d.code} onClick={() => s.set("dept", d.code)} data-testid={`${testId}-dept-${d.code}`}>
              <Icon name={d.icon} size={14} />{name(d)}
            </button>
          ))}
        </div>
      )}
      {(zone || store) && (
        <div className="filterbar-row">
          {zone && zoneList.length > (s.zone ? 0 : 1) && (
            <select className="input" aria-label={t("zone")} value={s.zone ?? ""} onChange={(e) => s.set("zone", e.target.value || null)} data-testid={`${testId}-zone`}>
              <option value="">{t("zone")}: {t("all")}</option>
              {zoneList.map((z) => <option key={z.id} value={z.id}>{lang === "ar" ? z.name_ar : z.name_en} ({z.code})</option>)}
            </select>
          )}
          {store && branchList.length > 1 && (
            <select className="input" aria-label={t("branch")} value={s.store ?? ""} onChange={(e) => s.set("store", e.target.value || null)} data-testid={`${testId}-store`}>
              <option value="">{t("branch")}: {t("all")}</option>
              {branchList.map((x) => <option key={x.store_code} value={x.store_code}>{x.name} · {x.store_code}</option>)}
            </select>
          )}
        </div>
      )}
      {(s.active > 0 || extra) && (
        <div className="filterbar-row" aria-label={t("activeFilters")}>
          {s.dept && !showDept && depts.find((d) => d.code === s.dept) && chip(name(depts.find((d) => d.code === s.dept)!), "dept")}
          {s.asset && chip(t("oneUnit"), "asset")}
          {extra}
          {s.active > 0 && (
            <button type="button" className="btn ghost sm" onClick={s.clear} data-testid={`${testId}-clear`}><Icon name="x" size={14} />{t("clearFilters")}</button>
          )}
        </div>
      )}
    </div>
  );
}

/** Active departments that have data of the given kinds (Settings decides which exist). */
export function useDeptOptions(sources: DeptSource[]) {
  const d = useDepartments();
  return (d.data ?? []).filter((x) => x.active && (sources as string[]).includes(x.source));
}
