import { useEffect, useMemo } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Shell } from "../../components/Shell";
import { Empty, ErrorBox, Loading } from "../../components/ui";
import { Icon } from "../../components/icons";
import { useCaptureWeeks, useWeekly } from "../../lib/maint";
import { addDays, cairoToday, weekStartOf } from "../../lib/week";
import { useI18n, type TKey } from "../../lib/i18n";
import type { WeekRow } from "../../lib/types";

const ORDER = ["fire", "refrigeration", "ac"] as const;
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
      {r.discipline !== "fire" && (mine || r.by_me !== r.done) && <span className="code num">{t("byMe")}: {nf(r.by_me)}</span>}
    </div>
  );
}

/** Admin: every technician's progress this week (Saturday → Friday, Cairo) and the archive of finished weeks. */
export default function Weekly() {
  const { t, nf, lang } = useI18n();
  const [params, setParams] = useSearchParams();
  const week = params.get("week");
  const w = useWeekly(week);
  const capture = useCaptureWeeks();
  useEffect(() => { capture.mutate(); }, []);   // archive any finished week once per visit
  const disc = (ORDER as readonly string[]).includes(params.get("disc") ?? "") ? (params.get("disc") as (typeof ORDER)[number]) : null;
  const groups = useMemo(() => ORDER.filter((d) => !disc || d === disc).map((d) => ({ d, rows: (w.data?.rows ?? []).filter((r) => r.discipline === d) })).filter((g) => g.rows.length), [w.data, disc]);
  const title = t("weeklyAchievement");
  if (w.isLoading) return <Shell title={title}><Loading /></Shell>;
  if (w.error || !w.data) return <Shell title={title}><ErrorBox error={w.error} onRetry={() => w.refetch()} /></Shell>;
  const d = w.data;
  const go = (ws: string | null) => { const n = new URLSearchParams(params); if (ws) n.set("week", ws); else n.delete("week"); setParams(n); };
  const setDisc = (x: string | null) => { const n = new URLSearchParams(params); if (x) n.set("disc", x); else n.delete("disc"); setParams(n, { replace: true }); };
  return (
    <Shell title={title}>
      <div className="card glass" style={{ padding: 12, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 12 }}>
        <button className="iconbtn" onClick={() => go(addDays(d.week_start, -7))} aria-label={t("prevWeek")} data-testid="prev-week">{lang === "ar" ? "→" : "←"}</button>
        <b className="num" data-testid="weekly-range">{t("weekFrom")} {d.week_start} {t("weekTo")} {d.week_end}</b>
        <button className="iconbtn" disabled={d.current} onClick={() => { const n = addDays(d.week_start, 7); go(n >= weekStartOf(cairoToday()) ? null : n); }} aria-label={t("nextWeek")}>{lang === "ar" ? "←" : "→"}</button>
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
        {([null, ...ORDER] as ((typeof ORDER)[number] | null)[]).map((x) => (
          <button key={x ?? "all"} aria-pressed={disc === x} onClick={() => setDisc(x)} data-testid={`wsec-${x ?? "all"}`}>{t(`tab_${x ?? "all"}` as TKey)}</button>
        ))}
      </div>
      {d.rows.some((r) => r.late) && <div className="banner warn">{t("lateCapture")}</div>}
      {groups.length === 0 ? <Empty /> : groups.map((g) => (
        <section key={g.d} className="card glass" style={{ padding: 14, marginBottom: 12 }} data-testid={`weekly-${g.d}`}>
          <h3 style={{ margin: "0 0 10px", display: "flex", gap: 8, alignItems: "center" }}>
            <Icon name={g.d === "fire" ? "flame" : g.d === "ac" ? "ac" : "fridge"} size={18} />{t(`disc_${g.d}` as TKey)}
            {g.d !== "fire" && <Link className="btn" style={{ marginInlineStart: "auto", fontSize: 13 }} to={`/admin/performance?disc=${g.d}`} data-testid={`perf-link-${g.d}`}>{t("techPerformance")}</Link>}
            {g.d === "fire" && /* fire stores belong to one technician each; zone units are shared, so no sum there */
              <span className="code num">{nf(g.rows.reduce((n, r) => n + Math.min(r.done, r.total), 0))}/{nf(g.rows.reduce((n, r) => n + r.total, 0))}</span>}
          </h3>
          <div className="rowlist">
            {g.rows.map((r) => (
              <Link key={r.staff_id} className="rowitem" style={{ gridTemplateColumns: "minmax(0,1fr)" }}
                to={g.d === "fire" ? `/admin/inspections?tech=${r.staff_id}&from=${d.week_start}&to=${d.week_end}` : `/admin/assets?tab=techs`}>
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
