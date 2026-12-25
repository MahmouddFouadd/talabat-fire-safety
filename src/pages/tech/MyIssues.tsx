import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Shell } from "../../components/Shell";
import { Empty, Field, Loaded, Modal } from "../../components/ui";
import { DraftNote, WaitingHere } from "../../components/WorkNotes";
import { EqIcon, useEq } from "../../components/EqIcon";
import { useMyIssues, type MyIssue } from "../../lib/fireIssues";
import { useI18n, type TKey } from "../../lib/i18n";
import { useServerText } from "../../lib/useServerText";
import { useWorkForm } from "../../lib/useWorkForm";

type Act = { issue: MyIssue; kind: "start" | "comment" | "resolve" };

/** Fire issues the admin assigned to the signed-in person: start, comment, finish. Assigning, closing and reopening stay with the admin. */
export default function MyIssues() {
  const { t, df, dir } = useI18n(); const eqm = useEq(); const txt = useServerText();
  const list = useMyIssues(); const [act, setAct] = useState<Act | null>(null);
  const [sp, setSp] = useSearchParams(); const focus = sp.get("issue");
  // opened from a notification: bring that issue into view
  useEffect(() => { if (focus && list.data) document.getElementById(`issue-${focus}`)?.scrollIntoView({ block: "center" }); }, [focus, list.data]);
  // ?do=resolve: waiting work opened again from the list
  const again = (["start", "comment", "resolve"] as const).find((x) => x === sp.get("do"));
  useEffect(() => { const issue = again && list.data?.find((i) => i.id === focus); if (issue) { setAct({ issue, kind: again }); setSp({ issue: issue.id }, { replace: true }); } }, [again, list.data]);
  return (
    <Shell title={t("fi_title")}>
      <p className="muted" style={{ marginTop: 0 }}>{t("fi_hint")}</p>
      {list.data === undefined ? <Loaded of={[list]}>{() => null}</Loaded>
        : list.data === null ? <div className="banner warn">{t("fi_notReady")}</div>
        : !list.data?.length ? <Empty text={t("fi_none")} /> : (
        <section className="card glass" data-testid="my-issues">
          {list.data.map((i) => (
            <div className="issue" key={i.id} id={`issue-${i.id}`} data-testid={`my-issue-${i.issue_code}`} style={i.id === focus ? { background: "var(--surface)", borderRadius: 14, paddingInline: 10 } : undefined}>
              <div className={`prio pr-${i.priority}`}><EqIcon code={i.equipment} icon={eqm.icon(i.equipment)} size={22} /></div>
              <div style={{ minWidth: 0 }}>
                <h4>{eqm.name(i.equipment)} — {i.store_name} <span className="code num">({i.store_code})</span></h4>
                <p>{txt.issue(i.description)}</p>
                <div className="meta num"><span className={`pill ${i.priority === "critical" ? "p-bad" : i.priority === "low" ? "p-none" : "p-warn"}`}>{t(`pr_${i.priority}` as TKey)}</span> <b>{t(`is_${i.status}` as TKey)}</b> · {i.issue_code} · {t("createdAt")} {df(i.created_at)}</div>
                {i.resolution_notes && <p style={{ marginTop: 6 }}><b>{t("resolutionNotes")}:</b> {i.resolution_notes}</p>}
                {i.events.length > 0 && (
                  <details style={{ marginTop: 6 }}>
                    <summary className="code">{t("issueHistory")} ({i.events.length})</summary>
                    <ul className="code" style={{ margin: "6px 0 0" }}>
                      {i.events.map((e) => <li key={e.id}>{df(e.at, true)} · {e.from_status && e.from_status !== e.to_status ? `${t(`is_${e.from_status}` as TKey)} ${dir === "rtl" ? "←" : "→"} ` : ""}{t(`is_${e.to_status}` as TKey)}{e.by ? ` · ${e.by}` : ""}{e.note ? ` — ${e.note}` : ""}</li>)}
                    </ul>
                  </details>
                )}
              </div>
              <WaitingHere match={(w) => w.group === `issue:${i.id}`} />
              <div className="flow">
                {i.status === "resolved" ? <span className="pill p-ok">{t("fi_waitClose")}</span> : i.status !== "closed" && <>
                  {i.status === "in_progress"
                    ? <button className="btn" onClick={() => setAct({ issue: i, kind: "comment" })}>{t("fi_comment")}</button>
                    : <button className="btn" onClick={() => setAct({ issue: i, kind: "start" })}>{t("startRepair")}</button>}
                  <button className="btn wine" onClick={() => setAct({ issue: i, kind: "resolve" })}>{t("resolve")}</button>
                </>}
              </div>
            </div>
          ))}
        </section>
      )}
      {act && <WorkDialog act={act} onClose={() => setAct(null)} />}
    </Shell>
  );
}

const NO_PHOTOS: never[] = [];
function WorkDialog({ act, onClose }: { act: Act; onClose: () => void }) {
  const { t } = useI18n(); const eqm = useEq(); const { issue } = act;
  const form = useWorkForm("issue", `${issue.id}:${act.kind}`, { note: "" }, NO_PHOTOS); const { note } = form.f;
  const label: TKey = act.kind === "start" ? "startRepair" : act.kind === "comment" ? "fi_comment" : "resolve";
  const required = act.kind !== "start";
  const save = async () => {
    const r = await form.save({ open: `/my-issues?issue=${issue.id}&do=${act.kind}`, group: `issue:${issue.id}`, place: { label: `${eqm.name(issue.equipment)} · ${issue.issue_code}`, store: issue.store_code, storeName: issue.store_name },
      body: { issue_id: issue.id, status: act.kind === "resolve" ? "resolved" : "in_progress", note: note.trim() || null } });
    if (r) { form.saved(r); onClose(); }
  };
  return (
    <Modal title={`${t(label)} — ${issue.issue_code}`} onClose={onClose} dirty={false}
      footer={<><button className="btn" onClick={onClose}>{t("cancel")}</button>
        <button className="btn pri" disabled={!form.ready || !!form.busy || (required && !note.trim())} data-testid="work-save" onClick={save}>{form.busy ?? t("save")}</button></>}>
      <div style={{ display: "grid", gap: 10 }}>
        <DraftNote form={form} />
        <Field label={t(act.kind === "resolve" ? "resolutionNotes" : act.kind === "comment" ? "fi_commentText" : "notes")}>
          <textarea className="input" maxLength={2000} value={note} disabled={!form.ready} onChange={(e) => form.set({ note: e.target.value })} required={required} />
        </Field>
      </div>
    </Modal>
  );
}
