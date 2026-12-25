import { useEffect, useMemo } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Shell } from "../../components/Shell";
import { Empty, ErrorBox, Loading } from "../../components/ui";
import { Icon } from "../../components/icons";
import { useSettings } from "../../lib/api";
import { useCaptureWeeks, useWeekly } from "../../lib/maint";
import { addDays, cairoToday, weekStartOf } from "../../lib/week";
import { useI18n, type TKey } from "../../lib/i18n";
import type { WeekRow } from "../../lib/types";
import { useDepartments } from "../../lib/filters";

export function pct(r: Pick<WeekRow, "done" | "total">) { return r.total ? Math.round((100 * Math.min(r.done, r.total)) / r.total) : null; }

export function Progress({ r, mine }: { r: WeekRow; mine?: boolean }) {
  const { t, nf } = useI18n();
  const p = pct(r);
  return (
    <div style={{ display: "grid", gap: 4 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
        <span className="num"><b>{nf(r.done)}</b> / {nf(r.total)} {r.discipline === "fire" ? t("storesWord") : t("unitsCount")}</span>
        <b className="num">{p === null ? "—" : `${nf(p)}%`}</b>
      </div>
      <div className="bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={p ?? 0} aria-label={`${r.staff_name} ${p ?? 0}%`}>
        <i style={{ width: `${p ?? 0}%` }} className={p === null ? "" : p >= 100 ? "b-ok" : p >= 50 ? "b-warn" : "b-bad"} />
      </div>
      {(r.by_me !== r.done || (mine && r.discipline !== "fire")) && <span className="code num">{t("byMe")}: {nf(r.by_me)}</span>}
    </div>
  );
}

/** Admin: every technician's progress this week (Saturday → Friday, Cairo) and the archive of finished weeks. */
export default function Weekly() {
  const { t, nf, lang } = useI18n();
  const [params, setParams] = useSearchParams();
  const week = params.get("week");
  const w = useWeekly(week);
  const capture = useCaptureWeeks(); const settings = useSettings();
  useEffect(() => { capture.mutate(); }, []);   // archive any finished week once per visit
  const depts = useDepartments();
  // fire safety, then the departments in the weekly achievement (Settings → Departments), then any other department found in the week's rows (archive)
  const ORDER = useMemo(() => {
    const o = ["fire", ...(depts.data ?? []).filter((x) => x.weekly_target && x.code !== "fire").map((x) => x.code)];
    for (const r of w.data?.rows ?? []) if (!o.includes(r.discipline)) o.push(r.discipline);
    return o;
  }, [depts.data, w.data]);
  const dept = (c: string) => depts.data?.find((x) => x.code === c);
  // one name per department everywhere: the one in Settings → Departments
  const label = (c: string) => { const x = dept(c); return !x ? t(`disc_${c}` as TKey) : lang === "ar" ? x.name_ar : x.name_en; };
  const disc = ORDER.includes(params.get("disc") ?? "") ? params.get("disc") : null;
  const groups = useMemo(() => ORDER.filter((d) => !disc || d === disc).map((d) => ({ d, rows: (w.data?.rows ?? []).filter((r) => r.discipline === d) })).filter((g) => g.rows.length), [w.data, disc, ORDER]);
  const title = t("weeklyAchievement");
  if (w.isLoading) return <Shell title={title}><Loading /></Shell>;
  if (w.error || !w.data) return <Shell title={title}><ErrorBox error={w.error} onRetry={() => w.refetch()} /></Shell>;
  const d = w.data;
  const go = (ws: string | null) => { const n = new URLSearchParams(params); if (ws) n.set("week", ws); else n.delete("week"); setParams(n); };
  const setDisc = (x: string | null) => { const n = new URLSearchParams(params); if (x) n.set("disc", x); else n.delete("disc"); setParams(n, { replace: true }); };
  return (
    <Shell title={title}>
      <div className="card glass" style={{ padding: 12, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 12 }}>
        <span className="weekrange"><button className="iconbtn" onClick={() => go(addDays(d.week_start, -7))} aria-label={t("prevWeek")} data-testid="prev-week">{lang === "ar" ? "→" : "←"}</button>
        <b className="num" data-testid="weekly-range">{t("weekFrom")} {d.week_start} {t("weekTo")} {d.week_end}</b>
        <button className="iconbtn" disabled={d.current} onClick={() => { const n = addDays(d.week_start, 7); go(n >= weekStartOf(cairoToday()) ? null : n); }} aria-label={t("nextWeek")}>{lang === "ar" ? "←" : "→"}</button></span>
        {d.current ? <span className="pill p-info">{t("currentWeek")}</span> : d.archived ? <span className="pill p-ok">{t("archivedWeek")}</span> : <span className="pill p-warn">{t("liveNotArchived")}</span>}
        {!d.current && <button className="btn" style={{ marginInlineStart: "auto" }} onClick={() => go(null)}>{t("currentWeek")}</button>}
        {d.weeks.length > 0 && (
          <select className="input" style={{ width: "auto", minHeight: 38 }} aria-label={t("archive")} value={d.current ? "" : d.week_start} onChange={(e) => go(e.target.value || null)}>
            <option value="">{t("archive")}…</option>
            {d.weeks.map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
        )}
      </div>
      <div className="segpills" role="group" aria-label={t("dashSection")} style={{ marginBottom: 12 }} data-testid="weekly-sections">
        {([null, ...ORDER] as (string | null)[]).map((x) => (
          <button key={x ?? "all"} aria-pressed={disc === x} onClick={() => setDisc(x)} data-testid={`wsec-${x ?? "all"}`}>{x ? label(x) : t("tab_all")}</button>
        ))}
      </div>
      {d.rows.some((r) => r.late) && <div className="banner warn">{t("lateCapture")}</div>}
      {groups.length === 0 ? <Empty /> : groups.map((g) => (
        <section key={g.d} className="card glass" style={{ padding: 14, marginBottom: 12 }} data-testid={`weekly-${g.d}`}>
          <h3 style={{ margin: "0 0 10px", display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <Icon name={g.d === "fire" ? "flame" : dept(g.d)?.icon ?? "wrench"} size={18} />{label(g.d)}
            {g.d !== "fire" && dept(g.d)?.builtin_role && <Link className="btn" style={{ marginInlineStart: "auto", fontSize: 13 }} to={`/admin/performance?disc=${g.d}`} data-testid={`perf-link-${g.d}`}>{t("techPerformance")}</Link>}
            {g.d === "fire" && settings.data?.tech_store_scope !== "zone" && /* branches belong to one technician each, unless a technician covers the whole zone; zone units are shared: no sum there */
              <span className="code num">{nf(g.rows.reduce((n, r) => n + Math.min(r.done, r.total), 0))}/{nf(g.rows.reduce((n, r) => n + r.total, 0))}</span>}
          </h3>
          <div className="rowlist">
            {g.rows.map((r) => (
              <Link key={r.staff_id} className="rowitem" style={{ gridTemplateColumns: "minmax(0,1fr)" }}
                to={g.d === "fire" ? `/admin/inspections?tech=${r.staff_id}&from=${d.week_start}&to=${d.week_end}` : dept(g.d)?.builtin_role ? `/admin/performance?disc=${g.d}${d.current ? "&p=week" : `&from=${d.week_start}&to=${d.week_end}`}` : `/admin/assets?tab=techs`}>
                <span><b>{r.staff_name}</b> <span className="code">{r.zones.join(" · ")}</span></span>
                <Progress r={r} />
              </Link>
            ))}
          </div>
        </section>
      ))}
    </Shell>
  );
}
