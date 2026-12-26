import { useId, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { useI18n } from "../lib/i18n";
import { useAuth } from "../lib/auth";
import { useStores, useZones } from "../lib/api";
import { roleDiscipline } from "../lib/discipline";
import { SCOPE_KEYS, useDepartments, useScope, type Department } from "../lib/filters";
import { Icon } from "./icons";

/** Which departments a page can filter by: the ones whose data lives where the page reads (fire module / units). */
export type DeptSource = "fire" | "assets";

/** The filters of a page. A computer shows them all; a phone shows one button with the number in use, and a tidy list when it is opened. */
export function FilterBox({ count, onClear, children, testId }: { count: number; onClear?: () => void; children: ReactNode; testId?: string }) {
  const { t, nf } = useI18n(); const [open, setOpen] = useState(false); const id = useId();
  return (
    <div className="fbox">
      <button type="button" className="btn fbox-btn" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} data-testid={testId ? `${testId}-open` : undefined}>
        <Icon name="filter" size={16} />{t("filters")}{count > 0 && <b className="num fbox-n">{nf(count)}</b>}
      </button>
      {count > 0 && onClear && <button type="button" className="btn ghost sm fbox-clear" onClick={onClear} data-testid={testId ? `${testId}-clear` : undefined}><Icon name="x" size={14} />{t("clearFilters")}</button>}
      <div id={id} className={`fbox-body ${open ? "open" : ""}`}>{children}</div>
    </div>
  );
}

/**
 * The one filter bar used across the app: department → zone → branch (→ unit, shown as a removable chip).
 * Values live in the URL (`dept`, `zone`, `store`, `asset`), so links from cards and reports open pre-filtered and
 * keep the filter. The branches come from the database already limited by the user's permissions (RLS) and the zones are
 * the ones of those branches (every user may read all zone names), so nobody can pick something outside their scope; the page passes the values to its server queries.
 * A department added in Settings appears here automatically when its data source matches the page.
 */
export function FilterBar({ sources = ["fire", "assets"], zone = true, store = true, extra, more, moreCount = 0, moreKeys = [], testId = "filterbar" }: {
  sources?: DeptSource[]; zone?: boolean; store?: boolean; extra?: ReactNode; testId?: string;
  /** the page's own lists in the same place (moreCount = how many are in use, moreKeys = their names in the address, for "clear") */
  more?: ReactNode; moreCount?: number; moreKeys?: string[];
}) {
  const { t, lang } = useI18n(); const { staff } = useAuth();
  const depts = useDeptOptions(sources);
  const deptQuery = useDepartments();
  const s = useScope(deptQuery.isLoading ? undefined : depts.map((d) => d.code));
  const zones = useZones(); const stores = useStores();
  const inScope = new Set((stores.data ?? []).map((x) => x.zone_id));
  const zoneList = (zones.data ?? []).filter((z) => staff?.role === "admin" || inScope.has(z.id) || z.id === s.zone);
  const locked = roleDiscipline(staff?.role) !== "all";                 // a technician works in one department only
  const branchList = (stores.data ?? []).filter((x) => x.active !== false && (!s.zone || x.zone_id === s.zone));
  const name = (d: Department) => (lang === "ar" ? d.name_ar : d.name_en);
  const showDept = !locked && depts.length > 1;
  const [sp, setSp] = useSearchParams();
  const count = s.active + moreCount;
  const clear = () => { if (!moreKeys.length) return s.clear(); const n = new URLSearchParams(sp); [...SCOPE_KEYS, ...moreKeys, "page"].forEach((k) => n.delete(k)); setSp(n, { replace: true }); };
  const hasBody = !!more || showDept || (zone && zoneList.length > (s.zone ? 0 : 1)) || (store && branchList.length > 1);
  const curDept = depts.find((d) => d.code === s.dept); const curZone = zoneList.find((z) => z.id === s.zone); const curStore = branchList.find((x) => x.store_code === s.store);
  const chip = (label: string, k: "dept" | "zone" | "store" | "asset", phone?: boolean) => (
    <button key={k} type="button" className={`pill p-info ${phone ? "bn-only" : ""}`} onClick={() => s.set(k, null)} data-testid={`${testId}-x-${k}`} aria-label={`${t("remove")}: ${label}`}>{label} ×</button>
  );
  return (
    <div className="filterbar" data-testid={testId} role="search" aria-label={t("filters")}>
      {hasBody && <FilterBox count={count} testId={testId}>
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
      {(zone || store || more) && (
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
          {more}
        </div>
      )}
      </FilterBox>}
      {(count > 0 || extra) && (
        <div className="filterbar-row fb-chips" aria-label={t("activeFilters")}>
          {curDept && chip(name(curDept), "dept", showDept)}
          {/* on a phone the lists are folded away: what is chosen is written out in full */}
          {zone && curZone && chip(lang === "ar" ? curZone.name_ar : curZone.name_en, "zone", true)}
          {store && curStore && chip(`${curStore.name} · ${curStore.store_code}`, "store", true)}
          {s.asset && chip(t("oneUnit"), "asset")}
          {extra}
          {count > 0 && (
            <button type="button" className="btn ghost sm" onClick={clear} data-testid={`${testId}-clear`}><Icon name="x" size={14} />{t("clearFilters")}</button>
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