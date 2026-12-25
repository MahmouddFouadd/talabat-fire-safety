import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Shell } from "../../components/Shell";
import { Empty, Field, Loaded, Modal } from "../../components/ui";
import { DraftNote, WaitingHere } from "../../components/WorkNotes";
import { useEq } from "../../components/EqIcon";
import { FireIssueCard } from "../../components/FireIssueCard";
import { PhotoPicker } from "../../components/Photos";
import { useMyIssues, type MyIssue } from "../../lib/fireIssues";
import { useI18n, type TKey } from "../../lib/i18n";
import { useWorkForm } from "../../lib/useWorkForm";

type Act = { issue: MyIssue; kind: "start" | "comment" | "resolve" };

/** Fire issues the admin assigned to the signed-in person: start, comment, finish. Assigning, closing and reopening stay with the admin. */
export default function MyIssues() {
  const { t } = useI18n();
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
            <FireIssueCard key={i.id} i={i} focus={i.id === focus} testId={`my-issue-${i.issue_code}`}>
              <WaitingHere match={(w) => w.group === `issue:${i.id}`} />
              <div className="flow">
                {i.status === "resolved" ? <span className="pill p-ok">{t("fi_waitClose")}</span> : i.status !== "closed" && <>
                  {i.status === "in_progress"
                    ? <button className="btn" onClick={() => setAct({ issue: i, kind: "comment" })}>{t("fi_comment")}</button>
                    : <button className="btn" onClick={() => setAct({ issue: i, kind: "start" })}>{t("startRepair")}</button>}
                  <button className="btn wine" onClick={() => setAct({ issue: i, kind: "resolve" })}>{t("resolve")}</button>
                </>}
              </div>
            </FireIssueCard>
          ))}
        </section>
      )}
      {act && <WorkDialog act={act} onClose={() => setAct(null)} />}
    </Shell>
  );
}

const SLOTS = ["photos"] as const;
function WorkDialog({ act, onClose }: { act: Act; onClose: () => void }) {
  const { t } = useI18n(); const eqm = useEq(); const { issue } = act;
  const form = useWorkForm("issue", `${issue.id}:${act.kind}`, { note: "" }, SLOTS); const { note } = form.f;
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
        {/* the answer carries photos from migration 44 on: before it the server has no place for them */}
        {issue.photos && <PhotoPicker files={form.files.photos} onChange={(l) => form.setFiles("photos", l)} label={t("fr_repairPhotos")} min={0} testId="issue-photos" />}
      </div>
    </Modal>
  );
}
