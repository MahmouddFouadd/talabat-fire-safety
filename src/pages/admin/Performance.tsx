import { useEffect } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { FilterBar } from "../../components/FilterBar";
import { unitDepts, useDepartments, useScope } from "../../lib/filters";
import { membershipOverlaps, useTeamMembers, useTeams } from "../../lib/teams";
import { useZones } from "../../lib/api";
import { Shell } from "../../components/Shell";
import { Crumbs } from "../../components/Crumbs";
import { Empty, Loaded } from "../../components/ui";
import { Icon } from "../../components/icons";
import { useTechPerformance } from "../../lib/maint";
import { addDays, cairoToday, weekStartOf } from "../../lib/week";
import { useI18n, type TKey } from "../../lib/i18n";
import { useAuth } from "../../lib/auth";
import type { TechPerf } from "../../lib/types";

const PRESETS = ["week", "4w", "30", "90"] as const;
type Preset = (typeof PRESETS)[number];
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** the [from, to] Cairo days of a preset; weeks start on Saturday */
export function presetRange(p: Preset, today = cairoToday()): [string, string] {
  if (p === "week") return [weekStartOf(today), today];
  if (p === "4w") return [addDays(weekStartOf(today), -21), today];
  return [addDays(today, -(Number(p) - 1)), today];
}

/** Admin: what each refrigeration / AC technician did in a period — faults resolved (and how fast), started,
    repairs, audits and periodic service, what is still open in their zones, and the last eight weeks.
    Figures come from tech_performance (migration 22), counted from the permanent records. URL: ?disc=&p=&from=&to= */
export default function Performance() {
  const { t, nf, lang } = useI18n();
  const [sp, setSp] = useSearchParams();
  // sections: every equipment department (Settings → Departments); before migration 34 the database takes refrigeration / AC only
  const depts = useDepartments();
  const units = unitDepts(depts.data).filter((d) => d.configurable !== false || d.code === "refrigeration" || d.code === "ac");
  const SECTIONS = units.map((d) => d.code);
  const scope = useScope(depts.isLoading ? undefined : SECTIONS); const zones = useZones();
  const disc = scope.dept;
  // team filter (migration 35): technicians who were members of the chosen team at any time in the report period
  // (membership history is kept, so a past period still shows the people who were in the team then)
  const teams = useTeams(); const members = useTeamMembers();
  // a team belongs to one department: a team of another department is not a filter of this list
  const team = (teams.data ?? []).find((x) => x.id === sp.get("team") && (!disc || x.department === disc)) ?? null;
  useEffect(() => {
    const id = sp.get("team");
    if (id && teams.data && !teams.data.some((x) => x.id === id && x.active && (!disc || x.department === disc))) {
      const n = new URLSearchParams(sp); n.delete("team"); setSp(n, { replace: true });
    }
  }, [sp, teams.data, disc, setSp]);
  const inTeam = (id: string) => !team || (members.data ?? []).some((m) => m.team_id === team.id && m.staff_id === id
    && membershipOverlaps(m, from, to));
  const zoneCode = zones.data?.find((z) => z.id === scope.zone)?.code ?? null;
  const custom = DATE.test(sp.get("from") ?? "") && DATE.test(sp.get("to") ?? "");
  const preset: Preset | "custom" = custom ? "custom" : (PRESETS as readonly string[]).includes(sp.get("p") ?? "") ? (sp.get("p") as Preset) : "week";
  const [from, to] = custom ? [sp.get("from")!, sp.get("to")!] : presetRange(preset as Preset);
  const perf = useTechPerformance(from, to, disc);
  const set = (ch: Record<string, string | null>) => { const n = new URLSearchParams(sp); for (const [k, v] of Object.entries(ch)) { if (v) n.set(k, v); else n.delete(k); } setSp(n, { replace: true }); };
  const title = t("techPerformance");
  const role = useAuth().staff?.role; const home = role === "admin" ? "/admin" : "/m";   // a manager's report is limited to their scope by the database
  const groups = SECTIONS.filter((d) => !disc || d === disc)
    .map((d) => ({ d, rows: (perf.data?.techs ?? []).filter((r) => r.discipline === d && (!zoneCode || r.zones.includes(zoneCode)) && inTeam(r.staff_id)) }))
    .filter((g) => g.rows.length);

  return (
    <Shell title={title}>
      <Crumbs items={[{ to: home, label: t(role === "admin" ? "dashboard" : role === "maintenance_manager" ? "managerHome" : "ac_myWork") }, { label: title }]} />
      <p className="muted desk-only" style={{ marginTop: 0 }}>{t("perfHint")}</p>
      <FilterBar sources={["assets"]} store={false} testId="perf-filter" moreCount={team ? 1 : 0} moreKeys={["team"]} />
      <div className="card glass" style={{ padding: 12, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 12 }}>
        <div className="segpills" role="group" aria-label={t("period")} style={{ padding: 0 }} data-testid="perf-periods">
          {PRESETS.map((p) => (
            <button key={p} aria-pressed={preset === p} onClick={() => set({ p: p === "week" ? null : p, from: null, to: null })} data-testid={`pp-${p}`}>{t(`pf_${p}` as TKey)}</button>
          ))}
          <button aria-pressed={preset === "custom"} onClick={() => set({ p: null, from, to })} data-testid="pp-custom">{t("pf_custom")}</button>
        </div>
        {preset === "custom" ? (
          <span style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
            <label style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>{t("mnt_dateFrom")}<input type="date" className="input" style={{ width: "auto" }} value={from} max={to} onChange={(e) => e.target.value && set({ from: e.target.value })} data-testid="perf-from" /></label>
            <label style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>{t("mnt_dateTo")}<input type="date" className="input" style={{ width: "auto" }} value={to} min={from} onChange={(e) => e.target.value && set({ to: e.target.value })} data-testid="perf-to" /></label>
          </span>
        ) : <b className="num" data-testid="perf-range">{from} → {to}</b>}
        {(teams.data ?? []).length > 0 && (
          <select className="input" style={{ width: "auto", minHeight: 38 }} aria-label={t("tm_team")} value={team?.id ?? ""} onChange={(e) => set({ team: e.target.value || null })} data-testid="perf-team">
            <option value="">{t("tm_allTeams")}</option>
            {(teams.data ?? []).filter((x) => x.active && (!disc || x.department === disc)).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        )}
      </div>
      <Loaded of={[perf]}>{() => groups.length === 0 ? <Empty /> : groups.map((g) => (
          <section key={g.d} style={{ marginBottom: 16 }} data-testid={`perf-${g.d}`}>
            <h3 style={{ margin: "0 0 8px", display: "flex", gap: 8, alignItems: "center" }}>
              <Icon name={units.find((u) => u.code === g.d)?.icon ?? "wrench"} size={18} />{g.d === "refrigeration" || g.d === "ac" ? t(`disc_${g.d}` as TKey) : (() => { const u = units.find((x) => x.code === g.d); return u ? (lang === "ar" ? u.name_ar : u.name_en) : g.d; })()}
              <span className="code num">{nf(g.rows.reduce((n, r) => n + r.resolved, 0))} {t("pfResolved")}</span>
            </h3>
            <div className="grid g2">{g.rows.map((r) => <TechCard key={r.staff_id} r={r} from={from} to={to} />)}</div>
          </section>
        ))}</Loaded>
    </Shell>
  );
}

function TechCard({ r, from, to }: { r: TechPerf; from: string; to: string }) {
  const { t, nf } = useI18n();
  const idle = !r.resolved && !r.started && !r.repairs && !r.service && !r.notes;
  const max = Math.max(1, ...r.weeks.map((w) => w.resolved));
  const hours = r.avg_hours === null ? "—" : r.avg_hours < 48 ? `${nf(r.avg_hours)} ${t("hours")}` : `${nf(Math.round((r.avg_hours / 24) * 10) / 10)} ${t("days")}`;
  const faultsLink = `/faults?status=resolved&category=${r.discipline}&by=${r.staff_id}&who=${encodeURIComponent(r.name)}&rfrom=${from}&rto=${to}`;
  return (
    <article className="card glass" style={{ padding: 14, display: "grid", gap: 10 }} data-testid="perf-card" data-staff={r.name}>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <b style={{ fontSize: 16 }}>{r.name}</b>
        {!r.active && <span className="pill p-none">{t("inactiveTech")}</span>}
        <span className="code">{r.zones.join(" · ")}</span>
        <Link className="btn sm" style={{ marginInlineStart: "auto" }} to={faultsLink} data-testid="perf-faults"><Icon name="wrench" size={14} />{t("pfOpenFaults")}</Link>
      </div>
      {idle && <div className="banner warn" style={{ margin: 0 }} data-testid="perf-idle">{t("pfNoActivity")}</div>}
      <div className="stats three" style={{ margin: 0 }}>
        <div className="stat"><b className="num" data-testid="pf-resolved">{nf(r.resolved)}</b><span>{t("pfResolved")}</span></div>
        <div className="stat"><b className="num" data-testid="pf-avg">{hours}</b><span>{t("pfAvg")}</span></div>
        <div className="stat"><b className="num">{nf(r.started)}</b><span>{t("pfStarted")}</span></div>
        <div className="stat"><b className="num">{nf(r.repairs)}</b><span>{t("pfRepairs")}</span></div>
        <div className="stat"><b className="num">{nf(r.service)}</b><span>{t("pfService")}</span></div>
        <div className="stat"><b className="num" style={{ color: r.open_now ? "var(--alarm)" : undefined }} data-testid="pf-open">{nf(r.open_now)}</b>
          <span>{t("pfOpen")}{r.oldest_open_days !== null && <> · {t("pfOldest")} {nf(r.oldest_open_days)} {t("days")}</>}</span></div>
      </div>
      <div>
        <div className="code" style={{ marginBottom: 4 }}>{t("pf8w")}</div>
        <div style={{ display: "flex", gap: 4, alignItems: "flex-end", height: 56 }} role="img" data-testid="perf-weeks"
          aria-label={`${t("pf8w")}: ${r.weeks.map((w) => `${w.week_start} ${w.resolved}`).join("، ")}`}>
          {r.weeks.map((w) => (
            <div key={w.week_start} title={`${w.week_start}: ${w.resolved} · ${t("pfService")} ${w.service}`} style={{ flex: 1, display: "grid", gap: 2, alignItems: "end", height: "100%" }}>
              <span className="code num" style={{ textAlign: "center", fontSize: 10 }}>{w.resolved ? nf(w.resolved) : ""}</span>
              <i style={{ display: "block", borderRadius: 4, height: `${Math.max(3, (40 * w.resolved) / max)}px`, background: w.resolved ? "var(--safe)" : "var(--line)" }} />
            </div>
          ))}
        </div>
      </div>
    </article>
  );
}