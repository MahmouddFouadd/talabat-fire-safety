import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { FilterBar } from "../../components/FilterBar";
import { Shell } from "../../components/Shell";
import { Empty, ErrorBox, Field, Kpi, Loading, Modal, Pager, useConfirm, useErrorToast, useToast } from "../../components/ui";
import { InspectionDetail } from "../../components/InspectionDetail";
import { EqIcon, useEq } from "../../components/EqIcon";
import { Icon } from "../../components/icons";
import { PAGE, rpc, useInvalidate, useIssueEvents, useIssues, useStaff, useUpdateIssue } from "../../lib/api";
import { useIssueAssignees, useIssueCounts, useIssuePhotos } from "../../lib/fireIssues";
import { pageInstead } from "../../lib/inspection";
import { useI18n, type TKey } from "../../lib/i18n";
import { qm } from "../../lib/fill";
import { IssuePhotos, SeenAgain } from "../../components/FireIssueCard";
import { useServerText } from "../../lib/useServerText";
import type { Issue, IssueStatus, Priority } from "../../lib/types";

type Act = { issue: Issue; to: IssueStatus };

export default function Issues() {
  const { t, nf, df, lang } = useI18n(); const txt = useServerText();
  // an empty status in the URL means "all"; without it the list shows the open ones
  // filters in the URL so dashboard / branch links open a filtered list and "back" keeps it
  const [sp, setSp] = useSearchParams();
  const f = { status: sp.get("status") ?? "active", priority: sp.get("priority") ?? "", zone: sp.get("zone") ?? "", store: sp.get("store") ?? "", equipment: sp.get("equipment") ?? "", page: Number(sp.get("page") ?? 0) || 0 };
  const setF = (n: typeof f) => {
    // rebuild from the current address so a filter change never drops the department / unit / other filters that live in the URL
    const p = new URLSearchParams(sp);
    ["status", "priority", "zone", "store", "equipment", "page", "exact"].forEach((k) => p.delete(k));
    for (const [k, v] of Object.entries(n)) {
      if (v === undefined || v === null) continue;
      if (v === "" && k !== "status") continue;
      if (k === "page" && !v) continue;
      if (k === "status" && v === "active") continue;
      p.set(k, String(v));
    }
    setSp(p, { replace: true });
  };
  const list = useIssues(f); const photos = useIssuePhotos((list.data?.rows ?? []).map((i) => i.id)); const staff = useStaff(); const counts = useIssueCounts(f);
  const eqm = useEq(); const inv = useInvalidate(); const toast = useToast(); const toastErr = useErrorToast(); const { ask, node } = useConfirm();
  async function removeIssue(i: Issue) {
    if (!(await ask(`${t("deleteConfirm")} ${i.issue_code}${qm(lang)}`, true))) return;
    try { await rpc("admin_delete_issue", { p_id: i.id }); await inv("issues", "dashboard", "store-status"); toast(t("deleted"), "ok"); } catch (e) { toastErr(e); }
  }
  const [act, setAct] = useState<Act | null>(null); const [ins, setIns] = useState<string | null>(null); const [hist, setHist] = useState<Issue | null>(null);
  const name = (id: string | null) => staff.data?.find((s) => s.id === id)?.full_name ?? "—";
  const set = (k: string, v: string) => setF({ ...f, [k]: v, page: 0 });
  // solving or deleting the last issue of the last page: go to the last page that exists
  const beyond = (list.error as { code?: string } | null)?.code === "PGRST103";   // the server's answer for a page far past the end
  const instead = beyond ? (f.page > 0 ? 0 : null) : list.data && !list.isPlaceholderData ? pageInstead(f.page, list.data.rows.length, list.data.count, PAGE) : null;
  useEffect(() => { if (instead !== null) setF({ ...f, page: instead }); }, [instead]);
  /** null (shown as "—") until the number is really known */
  const n = (k: "open" | "assigned" | "in_progress" | "done") => (counts.error ? null : counts.data?.[k] ?? null);

  return (
    <Shell title={t("issues")} actions={<Link className="btn" to="/fire/new" data-testid="fire-report"><Icon name="bell" size={16} />{t("fr_report")}</Link>}>
      <div className="grid g4 kpis-4" style={{ marginBottom: 12 }}>
        <Kpi dot="bad" label={t("is_open")} value={n("open")} onClick={() => set("status", "open")} />
        <Kpi dot="warn" label={t("is_assigned")} value={n("assigned")} onClick={() => set("status", "assigned")} />
        <Kpi dot="info" label={t("is_in_progress")} value={n("in_progress")} onClick={() => set("status", "in_progress")} />
        <Kpi dot="ok" label={t("fi_done")} value={n("done")} onClick={() => set("status", "done")} />
      </div>
      {counts.error && !list.error ? <ErrorBox error={counts.error} onRetry={() => counts.refetch()} /> : null}
      <FilterBar sources={["fire"]} testId="issues-filter" moreCount={[f.status !== "active", f.priority, f.equipment].filter(Boolean).length} moreKeys={["status", "priority", "equipment"]} more={<>
        <select className="input" value={f.status} onChange={(e) => set("status", e.target.value)} aria-label={t("status")}>
          <option value="active">{t("openIssues")}</option><option value="">{t("all")}</option>
          {(["open", "assigned", "in_progress", "resolved", "closed"] as IssueStatus[]).map((s) => <option key={s} value={s}>{t(`is_${s}` as TKey)}</option>)}
          <option value="done">{t("fi_done")}</option>
        </select>
        <select className="input" value={f.priority} onChange={(e) => set("priority", e.target.value)} aria-label={t("priority")}>
          <option value="">{t("priority")}: {t("all")}</option>
          {(["critical", "high", "medium", "low"] as Priority[]).map((p) => <option key={p} value={p}>{t(`pr_${p}` as TKey)}</option>)}
        </select>
      </>} />
      {f.equipment && <div className="chips" style={{ marginBottom: 8 }}>
        {f.equipment && <button className="pill p-info" onClick={() => set("equipment", "")} data-testid="clear-equipment">{eqm.name(f.equipment)} ×</button>}
      </div>}
      {list.isLoading || instead !== null ? <Loading /> : list.error ? <ErrorBox error={list.error} onRetry={() => list.refetch()} /> : !list.data?.rows.length ? <Empty text={t("fi_noneIssues")} /> : (
        <section className="card glass">
          {list.data.rows.map((i) => (
            <div className="issue" key={i.id}>
              <div className={`prio pr-${i.priority}`} title={`${eqm.name(i.equipment)} · ${t(`pr_${i.priority}` as TKey)}`}><EqIcon code={i.equipment} icon={eqm.icon(i.equipment)} size={22} /></div>
              <div>
                <h4>{eqm.name(i.equipment)} — {i.stores?.name} <span className="code num">({i.store_code})</span></h4>
                <p>{txt.issue(i.description)}</p>
                <div className="meta num"><span className={`pill ${i.priority === "critical" ? "p-bad" : i.priority === "low" ? "p-none" : "p-warn"}`}>{t(`pr_${i.priority}` as TKey)}</span> <SeenAgain n={i.seen_count} /> <b>{t(`is_${i.status}` as TKey)}</b> · {i.issue_code} · {t("createdAt")} {df(i.created_at)}
                  {i.assigned_to && <> · {t("assignTo")} {name(i.assigned_to)}</>}
                  {i.resolved_at && <> · {t("resolvedAt")} {df(i.resolved_at)}</>}</div>
                <IssuePhotos photos={photos.data?.[i.id]} />
                {i.resolution_notes && <p style={{ marginTop: 6 }}><b>{t("resolutionNotes")}:</b> {i.resolution_notes}</p>}
              </div>
              <div className="flow">
                {i.inspection_id && <button className="iconbtn" onClick={() => setIns(i.inspection_id)} title={t("fromInspection")} aria-label={t("fromInspection")}><Icon name="inspections" size={17} /></button>}
                <button className="iconbtn" onClick={() => setHist(i)} title={t("issueHistory")} aria-label={t("issueHistory")}><Icon name="history" size={17} /></button>
                {i.status === "open" && <button className="btn" onClick={() => setAct({ issue: i, to: "assigned" })}>{t("assign")}</button>}
                {i.status === "assigned" && <button className="btn" onClick={() => setAct({ issue: i, to: "in_progress" })}>{t("startRepair")}</button>}
                {!["resolved", "closed"].includes(i.status) && <button className="btn wine" onClick={() => setAct({ issue: i, to: "resolved" })}>{t("resolve")}</button>}
                {i.status === "resolved" && <button className="btn" onClick={() => setAct({ issue: i, to: "closed" })}>{t("closeIssue")}</button>}
                {["resolved", "closed"].includes(i.status) && <button className="btn" onClick={() => setAct({ issue: i, to: "open" })}>{t("reopen")}</button>}
                <button className="iconbtn" onClick={() => removeIssue(i)} title={t("delete")} aria-label={t("delete")} style={{ color: "var(--alarm)" }}><Icon name="x" size={17} /></button>
              </div>
            </div>
          ))}
          <Pager page={f.page} count={list.data.count} size={PAGE} onPage={(p) => setF({ ...f, page: p })} />
        </section>
      )}
      <p className="code" style={{ textAlign: "center" }}>{list.data ? `${nf(list.data.count)}` : ""}</p>
      {node}
      {act && <ActDialog act={act} current={act.issue.assigned_to ? name(act.issue.assigned_to) ?? "—" : "—"} onClose={() => setAct(null)} />}
      {ins && <InspectionDetail id={ins} onClose={() => setIns(null)} />}
      {hist && <History issue={hist} onClose={() => setHist(null)} />}
    </Shell>
  );
}

function ActDialog({ act, current, onClose }: { act: Act; current: string; onClose: () => void }) {
  const { t } = useI18n();
  const staff = useIssueAssignees(act.issue.id, act.to === "assigned" || act.to === "in_progress"); const upd = useUpdateIssue(); const toast = useToast(); const toastErr = useErrorToast(); const { ask, node } = useConfirm();
  const owner = act.issue.assigned_to;
  const [who, setWho] = useState(owner ?? "");
  // only closing continues the text of the solution; a reopening or a new solution needs its own words
  const [note, setNote] = useState(act.to === "closed" ? act.issue.resolution_notes ?? "" : "");
  // sent only when it is chosen here: this screen may be older than somebody else's assignment
  const picks = act.to === "assigned" || act.to === "in_progress"; const assigned = picks && who && (who !== owner || act.to === "assigned") ? who : null;
  const needsNote = act.to === "resolved" || act.to === "closed";
  const label = { assigned: "assign", in_progress: "startRepair", resolved: "resolve", closed: "closeIssue", open: "reopen" }[act.to as string] as TKey;
  return (
    <Modal title={`${t(label)} — ${act.issue.issue_code}`} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>{t("cancel")}</button>
        <button className="btn pri" disabled={upd.isPending || (act.to === "assigned" && !who) || (needsNote && !note.trim())}
          onClick={() => upd.mutate({ id: act.issue.id, status: act.to, assigned, note: note || null }, { onSuccess: () => { toast(t("saved"), "ok"); onClose(); }, onError: toastErr })}>{t("save")}</button></>}>
      <div style={{ display: "grid", gap: 12 }}>
        {picks && (staff.isLoading ? <Loading /> : staff.error ? <ErrorBox error={staff.error} onRetry={() => staff.refetch()} /> : (
          <Field label={t("assignTo")} hint={t("fi_assignHint")}>
            <select className="input" value={who} onChange={(e) => setWho(e.target.value)} data-testid="issue-assignee">
              {!owner && <option value="">—</option>}
              {/* an assignee who left or changed role stays visible until someone else is chosen */}
              {who && !staff.data?.some((s) => s.staff_id === who) && <option value={who}>{current}</option>}
              {staff.data?.map((s) => <option key={s.staff_id} value={s.staff_id}>{s.full_name}{s.role === "admin" ? ` · ${t("role_admin")}` : s.covers ? ` · ${t("fi_covers")}` : ""}</option>)}
            </select>
          </Field>
        ))}
        <Field label={needsNote ? t("resolutionNotes") : t("notes")}>
          <textarea className="input" maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} required={needsNote} />
        </Field>
      </div>
    </Modal>
  );
}

function History({ issue, onClose }: { issue: Issue; onClose: () => void }) {
  const txt = useServerText();
  const { t, df, dir } = useI18n();
  const ev = useIssueEvents(issue.id); const staff = useStaff();
  return (
    <Modal title={`${t("issueHistory")} — ${issue.issue_code}`} onClose={onClose} footer={<button className="btn" onClick={onClose}>{t("close")}</button>}>
      <div className="rev">
        <div className="r"><span>{t("is_open")}</span><span>{df(issue.created_at, true)}</span></div>
        {ev.data?.map((e) => (
          <div className="r" key={e.id} style={{ flexDirection: "column" }}>
            <div style={{ display: "flex", justifyContent: "space-between" }}><b>{e.from_status && e.from_status !== e.to_status ? `${t(`is_${e.from_status}` as TKey)} ${dir === "rtl" ? "←" : "→"} ` : ""}{t(`is_${e.to_status}` as TKey)}</b><span>{df(e.at, true)}</span></div>
            <span className="code">{staff.data?.find((s) => s.id === e.actor_id)?.full_name}{e.note ? ` — ${txt.issue(e.note)}` : ""}</span>
          </div>
        ))}
      </div>
    </Modal>
  );
}
