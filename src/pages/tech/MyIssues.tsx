import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Shell } from "../../components/Shell";
import { Empty, ErrorBox, Field, Loading, Modal, useErrorToast, useToast } from "../../components/ui";
import { EqIcon, useEq } from "../../components/EqIcon";
import { useMyIssues, useWorkOnIssue, type MyIssue } from "../../lib/fireIssues";
import { useI18n, type TKey } from "../../lib/i18n";
import { useServerText } from "../../lib/useServerText";

type Act = { issue: MyIssue; kind: "start" | "comment" | "resolve" };

/** Fire issues the admin assigned to the signed-in person: start, comment, finish. Assigning, closing and reopening stay with the admin. */
export default function MyIssues() {
  const { t, df, dir } = useI18n(); const eqm = useEq(); const txt = useServerText();
  const list = useMyIssues(); const [act, setAct] = useState<Act | null>(null);
  const [sp] = useSearchParams(); const focus = sp.get("issue");
  // opened from a notification: bring that issue into view
  useEffect(() => { if (focus && list.data) document.getElementById(`issue-${focus}`)?.scrollIntoView({ block: "center" }); }, [focus, list.data]);
  return (
    <Shell title={t("fi_title")}>
      <p className="muted" style={{ marginTop: 0 }}>{t("fi_hint")}</p>
      {list.isLoading ? <Loading /> : list.error ? <ErrorBox error={list.error} onRetry={() => list.refetch()} />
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

function WorkDialog({ act, onClose }: { act: Act; onClose: () => void }) {
  const { t } = useI18n(); const work = useWorkOnIssue(); const toast = useToast(); const toastErr = useErrorToast();
  const [note, setNote] = useState("");
  const label: TKey = act.kind === "start" ? "startRepair" : act.kind === "comment" ? "fi_comment" : "resolve";
  const required = act.kind !== "start";
  return (
    <Modal title={`${t(label)} — ${act.issue.issue_code}`} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>{t("cancel")}</button>
        <button className="btn pri" disabled={work.isPending || (required && !note.trim())} data-testid="work-save"
          onClick={() => work.mutate({ id: act.issue.id, status: act.kind === "resolve" ? "resolved" : "in_progress", note }, { onSuccess: () => { toast(t("saved"), "ok"); onClose(); }, onError: toastErr })}>{t("save")}</button></>}>
      <Field label={t(act.kind === "resolve" ? "resolutionNotes" : act.kind === "comment" ? "fi_commentText" : "notes")}>
        <textarea className="input" maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} required={required} />
      </Field>
    </Modal>
  );
}
