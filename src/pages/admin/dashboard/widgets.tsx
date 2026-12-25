/* Widget library for the customizable admin dashboard. Every widget reads real records (dashboard_summary,
   maint_dashboard, weekly_achievement, v_store_status) and every number / bar / row opens a filtered list.
   When a value cannot be computed the widget says so instead of showing 0. */
import { TypeName } from "../../../components/TypeName";
import { useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ErrorBox, Kpi, Loading } from "../../../components/ui";
import { EqIcon, useEq } from "../../../components/EqIcon";
import { Icon } from "../../../components/icons";
import { useI18n, type TKey } from "../../../lib/i18n";
import { addDays } from "../../../lib/week";
import type { Dashboard, StoreStatus, StoreStatusRow, Zone } from "../../../lib/types";
import type { MaintDashboard, Size } from "../../../lib/dashboard";
import type { UseQueryResult } from "@tanstack/react-query";
import type { WeeklyAchievement } from "../../../lib/types";
import { FaultStatusPill, useWhen } from "../../maint/Faults";
import { pct } from "../Weekly";
import { errorText } from "../../../lib/errors";
import type { Department } from "../../../lib/filters";
import { useCatalog } from "../../../lib/catalog";

export interface Ctx {
  zone: Zone | null;                                  // dashboard zone filter (null = whole company)
  fire: UseQueryResult<Dashboard>;
  maint: UseQueryResult<MaintDashboard>;
  stores: UseQueryResult<StoreStatusRow[]>;
  zones: Zone[];
  weekly: UseQueryResult<WeeklyAchievement>;
  /** dashboard section tab (null = all sections); the maint query is already filtered to that equipment department */
  disc: Section | null;
  /** equipment departments shown on the dashboard (from Settings → Departments) */
  units: Department[];
}
/** a dashboard section: "fire" or the code of an equipment department */
export type Section = string;
/** where a widget appears: the fire section, and/or every equipment department's section */
export type Tab = "fire" | "units";
/** equipment-department part of the section filter (null = all of them) */
const cat = (c: Ctx) => (c.disc && c.disc !== "fire" ? c.disc : null);
const dName = (d: Department, lang: string) => (lang === "ar" ? d.name_ar : d.name_en);
export type Group = "overview" | "fire" | "faults" | "maint" | "performance" | "notifications";
/** which technical area a widget reports on ("all" = cross-discipline); shown as a coloured dot on the card */
export type WidgetDisc = "all" | "fire" | "cold";
export interface WidgetDef { title: TKey; group: Group; icon: string; size: Size; disc: WidgetDisc; render: (c: Ctx) => ReactNode;
  /** dashboard sections that show this widget (empty = only in "All") */
  tabs: Tab[] }

/** drill-down link that keeps the dashboard zone filter (each list takes the zone in its own form) */
export function link(path: string, params: Record<string, string | number | null | undefined>, zone: Zone | null, zoneAs: "id" | "code" | null = "id") {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined && v !== "") p.set(k, String(v));
  if (zone && zoneAs && !p.has("zone")) p.set("zone", zoneAs === "id" ? zone.id : zone.code);
  const s = p.toString();
  return s ? `${path}?${s}` : path;
}
const daysAgo = (n: number) => { const d = new Date(Date.now() - n * 86400_000); return d.toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" }); };

function Wait<T>({ q, children }: { q: UseQueryResult<T>; children: (d: T) => ReactNode }) {
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorBox error={q.error} onRetry={() => q.refetch()} />;
  return <>{children(q.data)}</>;
}
/** a clickable bar row: label, bar, value */
function BarRow({ to, label, value, max, text }: { to: string; label: ReactNode; value: number; max: number; text: string }) {
  return (
    <Link className="row drill" to={to}>
      <span style={{ overflowWrap: "break-word", minWidth: 0 }}>{label}</span>
      <div className="track"><i style={{ width: `${max ? Math.max(value ? 2 : 0, (value / max) * 100) : 0}%` }} /></div>
      <span className="num" style={{ textAlign: "end" }}>{text}</span>
    </Link>
  );
}

const ORDER: StoreStatus[] = ["overdue", "never", "pending", "issues", "ok"];

/* ── fire safety ── */
function FireCompletion({ c }: { c: Ctx }) {
  const { t, nf, lang } = useI18n(); const nav = useNavigate();
  return <Wait q={c.fire}>{(s) => {
    const bs = (k: StoreStatus) => s.by_status[k] ?? 0;
    const done = bs("ok") + bs("issues");
    const p = s.stores ? Math.round((done / s.stores) * 100) : null;
    const pf = new Intl.NumberFormat(lang === "ar" ? "ar-EG-u-nu-latn" : "en-GB", { style: "percent" });
    return (
      <div className="hero-card" style={{ display: "flex", alignItems: "center", gap: 20, flexWrap: "wrap" }}>
        <button className="gauge plain" style={{ ["--p" as string]: p ?? 0 }} onClick={() => nav(link("/admin/stores", { status: "done" }, c.zone))} aria-label={`${t("completion")} ${p ?? "—"}%`}>
          <div><b className="num">{p === null ? "—" : pf.format(p / 100)}</b><span className="code">{t("completion")}</span></div>
        </button>
        <div>
          <div className="num" style={{ fontSize: 20, fontWeight: 600 }}>{nf(done)} {t("of")} {nf(s.stores)}</div>
          <p className="muted2" style={{ margin: "4px 0" }}>{t("doneThisWeek")}</p>
          {s.no_base > 0 && <button className="hero-chip" onClick={() => nav(link("/admin/equipment", { missing: 1 }, c.zone))}>{nf(s.no_base)} {t("noBase")}</button>}
        </div>
      </div>
    );
  }}</Wait>;
}
function FireKpis({ c }: { c: Ctx }) {
  const { t, nf } = useI18n(); const nav = useNavigate();
  return <Wait q={c.fire}>{(s) => {
    const bs = (k: StoreStatus) => s.by_status[k] ?? 0;
    return (
      <div className="grid g2">
        <Kpi dot="issues" label={t("st_issues")} value={bs("issues")} hint={t("doneThisWeek")} onClick={() => nav(link("/admin/stores", { status: "issues" }, c.zone))} />
        <Kpi dot="overdue" label={t("st_overdue")} value={bs("overdue")} hint={t("overdueHint")} onClick={() => nav(link("/admin/stores", { status: "overdue" }, c.zone))} />
        <Kpi dot="pending" label={t("st_pending")} value={bs("pending") + bs("never")} hint={`${nf(bs("never"))} ${t("st_never")}`} onClick={() => nav(link("/admin/stores", { status: "pending" }, c.zone))} />
        <Kpi dot="bad" label={t("openIssues")} value={s.open_issues} hint={`${nf(s.issues_by_priority.critical ?? 0)} ${t("criticalIssues")}`} onClick={() => nav(link("/admin/issues", {}, c.zone))} />
      </div>
    );
  }}</Wait>;
}
function FireByZone({ c }: { c: Ctx }) {
  const { t, nf, lang } = useI18n();
  return <Wait q={c.fire}>{(s) => (
    <div className="bars">
      {s.zones.length === 0 && <p className="muted">{t("empty")}</p>}
      {s.zones.map((z) => <BarRow key={z.id} to={`/admin/zone/${z.id}`} label={lang === "ar" ? z.name_ar : z.name_en} value={z.done} max={z.stores} text={`${nf(z.done)}/${nf(z.stores)}`} />)}
    </div>
  )}</Wait>;
}
function FireTrend({ c }: { c: Ctx }) {
  const { t, nf, df, lang } = useI18n();
  return <Wait q={c.fire}>{(s) => {
    const max = Math.max(1, ...s.trend.map((w) => w.inspections));
    return (
      <>
        <small className="muted"><i className="dot d-warn" /> {t("withIssues")}</small>
        <div className="trend">
          {s.trend.map((w) => (
            <Link className="b" key={w.week_start} to={link("/admin/inspections", { from: w.week_start, to: addDays(w.week_start, 6) }, c.zone, "code")}
              title={`${df(w.week_start)} — ${w.inspections}`} aria-label={`${df(w.week_start)}: ${nf(w.inspections)} ${t("inspections")}`}>
              <b className="num" style={{ color: "var(--ink)" }}>{w.inspections ? nf(w.inspections) : ""}</b>
              <div className="stack" style={{ height: `${(w.inspections / max) * 100}%` }}>
                <i className="w" style={{ height: `${w.inspections ? (w.with_issues / w.inspections) * 100 : 0}%` }} />
                <i style={{ flex: 1 }} />
              </div>
              <span className="num">{new Date(w.week_start + "T00:00:00").toLocaleDateString(lang === "ar" ? "ar-EG-u-nu-latn" : "en-GB", { day: "numeric", month: "numeric" })}</span>
            </Link>
          ))}
        </div>
      </>
    );
  }}</Wait>;
}
function FireByTech({ c }: { c: Ctx }) {
  const { t, nf } = useI18n();
  return <Wait q={c.fire}>{(s) => (
    <div className="bars">
      {s.techs.length === 0 && <p className="muted">{t("empty")}</p>}
      {s.techs.map((x) => <BarRow key={x.id} to={link("/admin/inspections", { tech: x.id, from: s.week_start, to: s.week_end ?? addDays(s.week_start, 6) }, c.zone, "code")}
        label={x.name} value={x.done} max={x.stores} text={`${nf(x.done)}/${nf(x.stores)}`} />)}
    </div>
  )}</Wait>;
}
function FireByEquipment({ c }: { c: Ctx }) {
  const { nf, t } = useI18n(); const eqm = useEq();
  return <Wait q={c.fire}>{(s) => {
    const keys = Object.entries(s.issues_by_equipment).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
    if (!keys.length) return <p className="muted">{t("noOpenIssues")}</p>;
    return (
      <div className="rev">
        {keys.map(([k, n]) => (
          <Link className="r drill" key={k} to={link("/admin/issues", { equipment: k }, c.zone)}>
            <span style={{ display: "inline-flex", gap: 10, alignItems: "center" }}><EqIcon code={k} icon={eqm.icon(k)} size={20} />{eqm.name(k)}</span><b className="num">{nf(n)}</b>
          </Link>
        ))}
      </div>
    );
  }}</Wait>;
}
function StoreMap({ c }: { c: Ctx }) {
  const { t, nf, lang } = useI18n(); const nav = useNavigate();
  const [f, setF] = useState<StoreStatus | "">("");
  return <Wait q={c.stores}>{(all) => {
    const stores = all.filter((x) => x.active && (!c.zone || x.zone_id === c.zone.id));
    const count = (k: StoreStatus) => stores.filter((x) => x.status === k).length;
    const sortS = (l: StoreStatusRow[]) => l.sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status));
    const groups = [...c.zones.map((z) => ({ z, list: sortS(stores.filter((x) => x.zone_id === z.id)) })),
      { z: { id: "none", code: "none", name_ar: t("noZone"), name_en: t("noZone"), sort: 9999, active: true } as Zone, list: sortS(stores.filter((x) => !x.zone_id || !c.zones.some((z) => z.id === x.zone_id))) }]
      .filter((g) => g.list.length);
    return (
      <>
        <div className="segpills" role="group" aria-label={t("status")} style={{ marginBottom: 14 }}>
          <button aria-pressed={f === ""} onClick={() => setF("")}>{t("allStores")} <b className="num">{nf(stores.length)}</b></button>
          {ORDER.map((k) => <button key={k} aria-pressed={f === k} onClick={() => setF(f === k ? "" : k)}><i className={`dot d-${k}`} />{t(`st_${k}` as TKey)} <b className="num">{nf(count(k))}</b></button>)}
        </div>
        <div className="zonemap">
          {groups.map(({ z, list }) => (
            <div key={z.id} className="zone-block">
              <div className="zone-head">{z.id === "none" ? <b>{z.name_ar}</b> : <Link to={`/admin/zone/${z.id}`}><b>{lang === "ar" ? z.name_ar : z.name_en}</b></Link>}
                <span className="code num">{nf(list.filter((x) => x.status === "ok" || x.status === "issues").length)}/{nf(list.length)}</span></div>
              <div className="dots">
                {list.map((x) => <button key={x.store_code} className={`sq s-${x.status} ${f && f !== x.status ? "dim" : ""}`} title={`${x.name} · ${x.store_code} · ${t(`st_${x.status}` as TKey)}`}
                  aria-label={`${x.name} ${t(`st_${x.status}` as TKey)}`} onClick={() => nav(`/admin/branch/${encodeURIComponent(x.store_code)}`)} />)}
              </div>
            </div>
          ))}
        </div>
        {f && <p style={{ marginBottom: 0 }}><Link to={link("/admin/stores", { status: f }, c.zone)}>{t("openList")} ({nf(count(f))})</Link></p>}
        <div className="legend" style={{ marginTop: 12, marginBottom: 0 }}>{ORDER.map((k) => <span key={k}><i className={`sq s-${k} mini`} />{t(`st_${k}` as TKey)}</span>)}</div>
      </>
    );
  }}</Wait>;
}

/* ── refrigeration / AC faults ── */
function FaultKpis({ c }: { c: Ctx }) {
  const { t, nf, lang } = useI18n(); const nav = useNavigate();
  const dept = c.units.find((d) => d.code === cat(c));
  return <Wait q={c.maint}>{(m) => (
    <div className="grid g2">
      <Kpi dot="bad" label={t("is_open")} value={m.faults.open} hint={dept ? dName(dept, lang) : t("fridgeFaults")} onClick={() => nav(link("/faults", { status: "open", category: cat(c) }, c.zone))} />
      <Kpi dot="info" label={t("is_in_progress")} value={m.faults.in_progress} onClick={() => nav(link("/faults", { status: "in_progress", category: cat(c) }, c.zone))} />
      {m.faults.pending_close !== undefined && <Kpi dot="warn" label={t("is_pending_close")} value={m.faults.pending_close} onClick={() => nav(link("/faults", { status: "pending_close", category: cat(c) }, c.zone))} />}
      <Kpi dot="warn" label={t("repeatFaults")} value={m.faults.repeat_30d} hint={t("repeatHint")} onClick={() => nav(link("/faults", { repeat: 1, category: cat(c) }, c.zone))} />
      <Kpi dot="ok" label={t("avgResolution")} value={m.faults.avg_resolution_hours} unit={t("hoursShort")}
        hint={m.faults.avg_resolution_hours === null ? t("noResolved90") : `${nf(m.faults.resolved_90d)} ${t("resolved90")}`}
        onClick={() => nav(link("/faults", { status: "resolved", rfrom: daysAgo(90), category: cat(c) }, c.zone))} />
    </div>
  )}</Wait>;
}
function FaultsByZone({ c }: { c: Ctx }) {
  const { t, nf, lang } = useI18n();
  return <Wait q={c.maint}>{(m) => {
    if (!m.by_zone.length) return <p className="muted">{t("noFaults")}</p>;
    const max = Math.max(...m.by_zone.map((z) => z.active));
    return <div className="bars">{m.by_zone.map((z) => <BarRow key={z.id} to={link("/faults", { zone: z.id, category: cat(c) }, null)} label={lang === "ar" ? z.name_ar : z.name_en} value={z.active} max={max} text={nf(z.active)} />)}</div>;
  }}</Wait>;
}
function FaultsByType({ c }: { c: Ctx }) {
  const { t, nf } = useI18n(); const catalog = useCatalog();
  const icon = (type: string) => c.units.find((d) => d.code === catalog.data?.find((x) => x.code === type)?.department)?.icon ?? "wrench";
  return <Wait q={c.maint}>{(m) => {
    if (!m.by_type.length) return <p className="muted">{t("noFaults")}</p>;
    return (
      <div className="rev">
        <div className="r muted code"><span>{t("type")}</span><span>{t("activeFaults")} · {t("last90")}</span></div>
        {m.by_type.map((x) => (
          <div className="r" key={x.type_code}>
            <span><Icon name={icon(x.type_code)} size={16} /> <TypeName code={x.type_code} /></span>
            {/* two numbers, two lists */}
            <span className="num two-links">
              <Link to={link("/faults", { type: x.type_code }, c.zone)} aria-label={`${t("activeFaults")}: ${nf(x.active)}`} data-testid={`active-${x.type_code}`}><b>{nf(x.active)}</b></Link>·
              <Link to={link("/faults", { type: x.type_code, status: "all", from: daysAgo(90) }, c.zone)} aria-label={`${t("last90")}: ${nf(x.last_90d)}`} data-testid={`last90-${x.type_code}`}>{nf(x.last_90d)}</Link>
            </span>
          </div>
        ))}
      </div>
    );
  }}</Wait>;
}
function RecentFaults({ c }: { c: Ctx }) {
  const { t } = useI18n(); const when = useWhen();
  return <Wait q={c.maint}>{(m) => !m.recent.length ? <p className="muted">{t("noFaults")}</p> : (
    <div className="rowlist">
      {m.recent.map((f) => (
        <Link key={f.id} to={`/faults/${f.id}`} className="rowitem one">
          <span className="rowhead"><span><b className="num">{f.asset_label}</b> · <span className="code num">{f.store_code}</span></span><FaultStatusPill s={f.status} /></span>
          <span className="clamp" dir="auto">{f.description}</span><span className="code">{when(f.reported_at)}</span>
        </Link>
      ))}
      <Link className="btn" style={{ justifySelf: "start" }} to={link("/faults", { category: cat(c) }, c.zone)}>{t("openList")}</Link>
    </div>
  )}</Wait>;
}

/* ── preventive maintenance ── */
function MaintDue({ c }: { c: Ctx }) {
  const { t, nf, lang } = useI18n();
  return <Wait q={c.maint}>{(m) => {
    const cats = c.units.filter((d) => (!cat(c) || d.code === cat(c)) && (m.due[d.code]?.units ?? 0) > 0);
    if (!cats.length) return <p className="muted">{t("noEquipment")}</p>;
    return (
      <div style={{ display: "grid", gap: 10 }}>
        {cats.map((dep) => {
          const k = dep.code; const d = m.due[k]!;
          const planned = d.units - d.no_plan;
          return (
            <div key={k} className="due-line" data-testid={`due-${k}`}>
              <b><Icon name={dep.icon} size={16} /> {dName(dep, lang)}</b>
              {planned === 0 ? <Link to="/admin/assets?tab=plans" className="pill p-none">{t("noPlanSet")} — {t("plans")}</Link> : (
                <span className="chips">
                  <Link className="pill p-bad num" to={link("/admin/due", { category: k, status: "overdue" }, c.zone)}>{t("due_overdue")}: {nf(d.overdue)}</Link>
                  <Link className="pill p-warn num" to={link("/admin/due", { category: k, status: "due" }, c.zone)}>{t("due_due")}: {nf(d.due)}</Link>
                  <Link className="pill p-ok num" to={link("/admin/due", { category: k, status: "ok" }, c.zone)}>{t("due_ok")}: {nf(d.ok)}</Link>
                  {d.no_plan > 0 && <Link className="pill p-none num" to={link("/admin/due", { category: k, status: "no_plan" }, c.zone)}>{t("due_no_plan")}: {nf(d.no_plan)}</Link>}
                  {(d.unapproved ?? 0) > 0 && <Link className="pill p-info num" to={link("/admin/due", { category: k, status: "unapproved" }, c.zone)}>{t("due_unapproved")}: {nf(d.unapproved!)}</Link>}
                </span>
              )}
            </div>
          );
        })}
        {m.overdue_units.length > 0 && (
          <div className="rowlist">
            {m.overdue_units.map((u) => (
              <Link key={u.asset_id} to={`/asset/${u.asset_id}`} className="rowitem">
                <span><b className="num">{u.label}</b> · {u.store_name} <span className="code num">{u.store_code}</span></span>
                <span className={`pill ${u.status === "overdue" ? "p-bad" : "p-warn"} num`}>{u.status === "overdue" ? `${nf(u.days_overdue ?? 0)} ${t("daysLate")}` : t("due_due")}</span>
              </Link>
            ))}
          </div>
        )}
      </div>
    );
  }}</Wait>;
}

/* ── refrigeration / AC: this week's completion (units audited / serviced, each unit once) ── */
function ColdWeek({ c }: { c: Ctx }) {
  const { t, nf, lang } = useI18n();
  return <Wait q={c.maint}>{(m) => {
    if (!m.week) return <p className="muted" data-testid="needs-migration">{errorText({ code: "PGRST202" }, lang)}</p>;   // database without migration 21
    // the departments counted in the weekly achievement (Settings → Departments)
    const cats = c.units.filter((d) => d.weekly_target && (!cat(c) || d.code === cat(c)));
    if (!cats.length) return <p className="muted">{t("noEquipment")}</p>;
    return (
      <div style={{ display: "grid", gap: 12 }}>
        {cats.map((dep) => {
          const k = dep.code; const x = m.week!.by_category[k];
          const p = x && x.units ? Math.round((100 * Math.min(x.done, x.units)) / x.units) : null;
          return (
            <Link key={k} className="drill" to={`/admin/weekly?disc=${k}`} data-testid={`week-${k}`} style={{ display: "grid", gap: 4, color: "inherit", textDecoration: "none" }}>
              <span style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                <b><Icon name={dep.icon} size={16} /> {dName(dep, lang)}</b>
                <b className="num">{p === null ? "—" : `${nf(p)}%`}</b>
              </span>
              <div className="bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={p ?? 0} aria-label={`${dName(dep, lang)} ${p ?? 0}%`}>
                <i style={{ width: `${p ?? 0}%` }} className={p === null ? "" : p >= 100 ? "b-ok" : p >= 50 ? "b-warn" : "b-bad"} />
              </div>
              <span className="code num">{x ? `${nf(x.done)} / ${nf(x.units)} ${t("unitsDoneWeek")}` : t("noEquipment")}</span>
            </Link>
          );
        })}
      </div>
    );
  }}</Wait>;
}

/** the figures of this card are always the whole company's: said on the card when a zone is chosen */
function WholeCompany({ c }: { c: Ctx }) { const { t } = useI18n(); return c.zone ? <p className="whole"><span className="pill p-none">{t("sh_allZonesCard")}</span></p> : null; }

/* ── performance ── */
function WeeklyTeam({ c }: { c: Ctx }) {
  const { t, nf } = useI18n();
  return <Wait q={c.weekly}>{(w) => {
    const rows = w.rows.filter((r) => r.total > 0 && (!c.disc || r.discipline === c.disc)).map((r) => ({ r, p: pct(r)! })).sort((a, b) => a.p - b.p).slice(0, c.disc ? 12 : 8);
    if (!rows.length) return <p className="muted">{t("empty")}</p>;
    return (
      <div className="bars">
        <WholeCompany c={c} />
        {rows.map(({ r, p }) => <BarRow key={`${r.staff_id}-${r.discipline}`} to={r.discipline === "fire" ? link("/admin/inspections", { tech: r.staff_id, from: w.week_start, to: w.week_end }, null) : `/admin/weekly?disc=${r.discipline}`}
          label={<><Icon name={r.discipline === "fire" ? "flame" : c.units.find((d) => d.code === r.discipline)?.icon ?? "wrench"} size={14} /> {r.staff_name}</>} value={r.done} max={r.total} text={`${nf(p)}%`} />)}
        <Link to={c.disc ? `/admin/weekly?disc=${c.disc}` : "/admin/weekly"} className="code">{t("weeklyAchievement")} ›</Link>
      </div>
    );
  }}</Wait>;
}

/* ── notifications ── */
function NotifHealth({ c }: { c: Ctx }) {
  const { t, nf } = useI18n(); const nav = useNavigate();
  return <Wait q={c.maint}>{(m) => (<>
    <WholeCompany c={c} />
    <div className="grid g2">
      <Kpi dot={m.notifications.unread_24h ? "bad" : "ok"} label={t("notSeen24h")} value={m.notifications.unread_24h} hint={`${nf(m.notifications.recipients_24h)} ${t("recipient")}`} onClick={() => nav("/admin/notifications")} />
      <Kpi dot="info" label={t("sent7d")} value={m.notifications.sent_7d} hint={t("inAppOnly")} onClick={() => nav("/admin/notifications?days=7")} />
    </div>
  </>)}</Wait>;
}

export const WIDGETS: Record<string, WidgetDef> = {
  fire_completion: { title: "completion", group: "overview", icon: "dashboard", size: "m", disc: "fire", tabs: ["fire"], render: (c) => <FireCompletion c={c} /> },
  fire_kpis: { title: "w_fireKpis", group: "overview", icon: "flame", size: "m", disc: "fire", tabs: ["fire"], render: (c) => <FireKpis c={c} /> },
  cold_week: { title: "w_coldWeek", group: "maint", icon: "check", size: "m", disc: "cold", tabs: ["units"], render: (c) => <ColdWeek c={c} /> },
  faults_kpis: { title: "w_faultKpis", group: "faults", icon: "wrench", size: "m", disc: "cold", tabs: ["units"], render: (c) => <FaultKpis c={c} /> },
  maint_due: { title: "w_maintDue", group: "maint", icon: "timeline", size: "m", disc: "cold", tabs: ["units"], render: (c) => <MaintDue c={c} /> },
  fire_by_zone: { title: "byZone", group: "fire", icon: "zones", size: "m", disc: "fire", tabs: ["fire"], render: (c) => <FireByZone c={c} /> },
  fire_trend: { title: "trend", group: "fire", icon: "reports", size: "m", disc: "fire", tabs: ["fire"], render: (c) => <FireTrend c={c} /> },
  fire_by_tech: { title: "byTech", group: "performance", icon: "staff", size: "m", disc: "fire", tabs: ["fire"], render: (c) => <FireByTech c={c} /> },
  fire_by_equipment: { title: "byEquipment", group: "fire", icon: "equipment", size: "m", disc: "fire", tabs: ["fire"], render: (c) => <FireByEquipment c={c} /> },
  faults_by_zone: { title: "w_faultsByZone", group: "faults", icon: "zones", size: "m", disc: "cold", tabs: ["units"], render: (c) => <FaultsByZone c={c} /> },
  faults_by_type: { title: "w_faultsByType", group: "faults", icon: "fridge", size: "m", disc: "cold", tabs: ["units"], render: (c) => <FaultsByType c={c} /> },
  recent_faults: { title: "w_recentFaults", group: "faults", icon: "issues", size: "m", disc: "cold", tabs: ["units"], render: (c) => <RecentFaults c={c} /> },
  weekly_team: { title: "weeklyAchievement", group: "performance", icon: "check", size: "m", disc: "all", tabs: ["fire", "units"], render: (c) => <WeeklyTeam c={c} /> },
  notif_health: { title: "notifMonitor", group: "notifications", icon: "bell", size: "m", disc: "all", tabs: [], render: (c) => <NotifHealth c={c} /> },
  store_map: { title: "storeMap", group: "overview", icon: "stores", size: "l", disc: "fire", tabs: ["fire"], render: (c) => <StoreMap c={c} /> },
};
/** a section shows its widgets in the saved order with its week completion and team progress first; widgets of the
    section missing from the saved view are added at the end so every section is complete. Hidden widgets stay hidden. */
const PIN = ["fire_completion", "cold_week", "weekly_team"];
const inSection = (w: string, s: Section) => !!WIDGETS[w]?.tabs.includes(s === "fire" ? "fire" : "units");
export function sectionLayout(layout: { w: string; size: Size; hidden: boolean }[], s: Section) {
  const mine = layout.filter((x) => inSection(x.w, s));
  const extra = Object.keys(WIDGETS).filter((w) => inSection(w, s) && !layout.some((x) => x.w === w)).map((w) => ({ w, size: WIDGETS[w].size, hidden: false }));
  const rank = (w: string, i: number) => (PIN.includes(w) ? PIN.indexOf(w) : 100 + i);
  return [...mine, ...extra].map((x, i) => ({ x, k: rank(x.w, i) })).sort((a, b) => a.k - b.k).map((y) => y.x);
}
export const GROUPS: Group[] = ["overview", "fire", "faults", "maint", "performance", "notifications"];
export const DEFAULT_LAYOUT = ["fire_completion", "cold_week", "faults_kpis", "fire_kpis", "maint_due", "fire_by_zone", "faults_by_zone", "recent_faults", "fire_trend",
  "weekly_team", "fire_by_tech", "fire_by_equipment", "notif_health", "store_map"].map((w) => ({ w, size: WIDGETS[w].size, hidden: false }));
