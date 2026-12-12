import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Shell } from "../../components/Shell";
import { Empty, ErrorBox, Field, Kpi, Loading, Modal, Pager, useConfirm, useErrorToast, useToast } from "../../components/ui";
import { InspectionDetail } from "../../components/InspectionDetail";
import { EqIcon, useEq } from "../../components/EqIcon";
import { Icon } from "../../components/icons";
import { PAGE, rpc, useInvalidate, useDashboard, useIssueEvents, useIssues, useStaff, useUpdateIssue, useZones } from "../../lib/api";
import { useI18n, type TKey } from "../../lib/i18n";
import type { Issue, IssueStatus, Priority } from "../../lib/types";

type Act = { issue: Issue; to: IssueStatus };

export default function Issues() {
  const { t, nf, df, lang } = useI18n();
  // filters in the URL so dashboard / branch links open a filtered list and "back" keeps it
  const [sp, setSp] = useSearchParams();
  const f = { status: sp.get("status") ?? "active", priority: sp.get("priority") ?? "", zone: sp.get("zone") ?? "", store: sp.get("store") ?? "", equipment: sp.get("equipment") ?? "", page: Number(sp.get("page") ?? 0) || 0 };
  const setF = (n: typeof f) => setSp(Object.fromEntries(Object.entries(n).filter(([k, v]) => v !== "" && !(k === "page" && !v) && !(k === "status" && v === "active"))
    .map(([k, v]) => [k, String(v)])), { replace: true });
  const list = useIssues(f); const staff = useStaff(); const zones = useZones(); const dash = useDashboard(null);
  const eqm = useEq(); const inv = useInvalidate(); const toast = useToast(); const toastErr = useErrorToast(); const { ask, node } = useConfirm();
  async function removeIssue(i: Issue) {
    if (!(await ask(`${t("deleteConfirm")} ${i.issue_code}؟`, true))) return;
    try { await rpc("admin_delete_issue", { p_id: i.id }); await inv("issues", "dashboard", "store-status"); toast(t("deleted"), "ok"); } catch (e) { toastErr(e); }
  }
  const [act, setAct] = useState<Act | null>(null); const [ins, setIns] = useState<string | null>(null); const [hist, setHist] = useState<Issue | null>(null);
  const name = (id: string | null) => staff.data?.find((s) => s.id === id)?.full_name ?? "—";
  const set = (k: string, v: string) => setF({ ...f, [k]: v, page: 0 });
  const bs = dash.data?.issues_by_status ?? {};

  return (
    <Shell title={t("issues")}>
      <div className="grid g4" style={{ marginBottom: 16 }}>
        <Kpi dot="bad" label={t("is_open")} value={bs.open ?? 0} onClick={() => set("status", "open")} />
        <Kpi dot="warn" label={t("is_assigned")} value={bs.assigned ?? 0} onClick={() => set("status", "assigned")} />
        <Kpi dot="info" label={t("is_in_progress")} value={bs.in_progress ?? 0} onClick={() => set("status", "in_progress")} />
        <Kpi dot="ok" label={t("is_resolved")} value={(bs.resolved ?? 0) + (bs.closed ?? 0)} onClick={() => set("status", "resolved")} />
      </div>
      {(f.store || f.equipment) && <div className="chips" style={{ marginBottom: 8 }}>
        {f.store && <button className="pill p-info" onClick={() => set("store", "")} data-testid="clear-store">{t("store")}: {f.store} ×</button>}
        {f.equipment && <button className="pill p-info" onClick={() => set("equipment", "")} data-testid="clear-equipment">{eqm.name(f.equipment)} ×</button>}
      </div>}
      <div className="filters">
        <select className="input" value={f.status} onChange={(e) => set("status", e.target.value)} aria-label={t("status")}>
          <option value="active">{t("openIssues")}</option><option value="">{t("all")}</option>
          {(["open", "assigned", "in_progress", "resolved", "closed"] as IssueStatus[]).map((s) => <option key={s} value={s}>{t(`is_${s}` as TKey)}</option>)}
        </select>
        <select className="input" value={f.priority} onChange={(e) => set("priority", e.target.value)} aria-label={t("priority")}>
          <option value="">{t("priority")}: {t("all")}</option>
          {(["critical", "high", "medium", "low"] as Priority[]).map((p) => <option key={p} value={p}>{t(`pr_${p}` as TKey)}</option>)}
        </select>
        <select className="input" value={f.zone} onChange={(e) => set("zone", e.target.value)} aria-label={t("zone")}>
          <option value="">{t("allZones")}</option>{zones.data?.map((z) => <option key={z.id} value={z.id}>{lang === "ar" ? z.name_ar : z.name_en}</option>)}
        </select>
      </div>
      {list.isLoading ? <Loading /> : list.error ? <ErrorBox error={list.error} onRetry={() => list.refetch()} /> : !list.data?.rows.length ? <Empty /> : (
        <section className="card glass">
          {list.data.rows.map((i) => (
            <div className="issue" key={i.id}>
              <div className={`prio pr-${i.priority}`} title={`${eqm.name(i.equipment)} · ${t(`pr_${i.priority}` as TKey)}`}><EqIcon code={i.equipment} icon={eqm.icon(i.equipment)} size={22} /></div>
              <div>
                <h4>{eqm.name(i.equipment)} — {i.stores?.name} <span className="code num">({i.store_code})</span></h4>
                <p>{i.description}</p>
                <div className="meta num"><span className={`pill ${i.priority === "critical" ? "p-bad" : i.priority === "low" ? "p-none" : "p-warn"}`}>{t(`pr_${i.priority}` as TKey)}</span> <b>{t(`is_${i.status}` as TKey)}</b> · {i.issue_code} · {t("createdAt")} {df(i.created_at)}
                  {i.assigned_to && <> · {t("assignTo")} {name(i.assigned_to)}</>}
                  {i.resolved_at && <> · {t("resolvedAt")} {df(i.resolved_at)}</>}</div>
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
      {act && <ActDialog act={act} onClose={() => setAct(null)} />}
      {ins && <InspectionDetail id={ins} onClose={() => setIns(null)} />}
      {hist && <History issue={hist} onClose={() => setHist(null)} />}
    </Shell>
  );
}

function ActDialog({ act, onClose }: { act: Act; onClose: () => void }) {
  const { t } = useI18n();
  const staff = useStaff(); const upd = useUpdateIssue(); const toast = useToast(); const toastErr = useErrorToast();
  const [who, setWho] = useState(act.issue.assigned_to ?? ""); const [note, setNote] = useState(act.issue.resolution_notes ?? "");
  const needsNote = act.to === "resolved" || act.to === "closed";
  const label = { assigned: "assign", in_progress: "startRepair", resolved: "resolve", closed: "closeIssue", open: "reopen" }[act.to as string] as TKey;
  return (
    <Modal title={`${t(label)} — ${act.issue.issue_code}`} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>{t("cancel")}</button>
        <button className="btn pri" disabled={upd.isPending || (act.to === "assigned" && !who) || (needsNote && !note.trim())}
          onClick={() => upd.mutate({ id: act.issue.id, status: act.to, assigned: who || null, note: note || null }, { onSuccess: () => { toast(t("saved"), "ok"); onClose(); }, onError: toastErr })}>{t("save")}</button></>}>
      <div style={{ display: "grid", gap: 12 }}>
        {(act.to === "assigned" || act.to === "in_progress") && (
          <Field label={t("assignTo")}>
            <select className="input" value={who} onChange={(e) => setWho(e.target.value)}>
              <option value="">—</option>{staff.data?.filter((s) => s.active).map((s) => <option key={s.id} value={s.id}>{s.full_name}</option>)}
            </select>
          </Field>
        )}
        <Field label={needsNote ? t("resolutionNotes") : t("notes")}>
          <textarea className="input" maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} required={needsNote} />
        </Field>
      </div>
    </Modal>
  );
}

function History({ issue, onClose }: { issue: Issue; onClose: () => void }) {
  const { t, df, dir } = useI18n();
  const ev = useIssueEvents(issue.id); const staff = useStaff();
  return (
    <Modal title={`${t("issueHistory")} — ${issue.issue_code}`} onClose={onClose} footer={<button className="btn" onClick={onClose}>{t("close")}</button>}>
      <div className="rev">
        <div className="r"><span>{t("is_open")}</span><span>{df(issue.created_at, true)}</span></div>
        {ev.data?.map((e) => (
          <div className="r" key={e.id} style={{ flexDirection: "column" }}>
            <div style={{ display: "flex", justifyContent: "space-between" }}><b>{e.from_status ? t(`is_${e.from_status}` as TKey) : ""} {dir === "rtl" ? "←" : "→"} {t(`is_${e.to_status}` as TKey)}</b><span>{df(e.at, true)}</span></div>
            <span className="code">{staff.data?.find((s) => s.id === e.actor_id)?.full_name}{e.note ? ` — ${e.note}` : ""}</span>
          </div>
        ))}
      </div>
    </Modal>
  );
}
