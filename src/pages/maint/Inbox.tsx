import { useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Shell } from "../../components/Shell";
import { Empty, Loaded, Modal, useErrorToast } from "../../components/ui";
import { Icon } from "../../components/icons";
import { useMarkRead, useNotifications } from "../../lib/maint";
import { useIssue, useIssuePhotos, useMyIssues } from "../../lib/fireIssues";
import { useStores } from "../../lib/api";
import { IssuePhotos } from "../../components/FireIssueCard";
import { useEq } from "../../components/EqIcon";
import { useI18n, type TKey } from "../../lib/i18n";
import { useServerText } from "../../lib/useServerText";
import { useAuth } from "../../lib/auth";
import { useWhen } from "./Faults";

/** Where a fire-safety issue notification opens: the admin's issue list for that branch, the assignee's own issue, or
    (a technician who only covers the branch) the issue itself to read, over the inbox; the branch manager: the branch's list. */
export const issueLink = (store: string | null, admin: boolean, mine = "", id = "", branch = false) =>
  branch ? `/fire?issue=${id}` : mine ? `/my-issues?issue=${mine}` : admin ? `/admin/issues${store ? `?status=&store=${encodeURIComponent(store)}` : ""}` : `/inbox?issue=${id}`;

/** Persistent notification history (read ones stay). */
export default function Inbox() {
  const { t } = useI18n(); const txt = useServerText();
  const { staff } = useAuth();
  const [limit, setLimit] = useState(200);
  const n = useNotifications(staff?.id, limit);
  const mark = useMarkRead(useErrorToast()); const [sp] = useSearchParams(); const reading = sp.get("issue");
  const admin = staff?.role === "admin";
  const issues = useMyIssues(!admin && (n.data ?? []).some((x) => x.issue_id));
  /** the issue id when it is assigned to this person; other roles have no inspection screen, so they always go to their list */
  const mineOf = (id: string) => (!admin && (staff?.role !== "technician" || issues.data?.some((i) => i.id === id)) ? id : "");
  const nav = useNavigate();
  const ask = useRef(0);
  async function openIssue(store: string | null, id: string) {
    let mine = mineOf(id);
    const asked = ++ask.current; const here = location.hash;
    // assigned a moment ago: the saved list may not have it yet
    if (!mine && !admin && navigator.onLine) mine = (await issues.refetch()).data?.some((i) => i.id === id) ? id : "";
    if (asked === ask.current && here === location.hash) nav(issueLink(store, admin, mine, id, staff?.role === "branch_manager"));   // another page or message opened meanwhile stays
  }
  const when = useWhen();
  const unread = (n.data ?? []).filter((x) => !x.read_at).length;
  return (
    <Shell title={t("notifications")}
      actions={unread > 0 ? <button className="btn" disabled={mark.isPending} onClick={() => mark.mutate(null)}>{t("markAllRead")}</button> : undefined}>
      <Loaded of={[n]}>{() => !n.data?.length ? <Empty text={t("noNotifications")} /> : (
        <div className="rowlist" data-testid="inbox">
          {n.data.map((x) => (
            <button key={x.id} className={`notif ${x.read_at ? "" : "unread"}`}
              onClick={() => { if (!x.read_at) mark.mutate([x.id]); if (x.issue_id) void openIssue(x.store_code, x.issue_id); else if (x.audit_id) nav(`/audits/${x.audit_id}`); else if (x.fault_id) nav(`/faults/${x.fault_id}`); else if (x.asset_id) nav(`/asset/${x.asset_id}`); }}>
              <Icon name="bell" size={18} />
              <span style={{ minWidth: 0, flex: 1 }}>
                <b>{txt.title(x.title)}</b>
                <pre>{txt.body(x.body)}</pre>
                <span className="code">{when(x.created_at)}{x.read_at ? "" : ` · ${t("unread")}`}</span>
              </span>
            </button>
          ))}
          {/* one request returns at most 1000 rows */}
          {n.data.length >= limit && limit < 1000 && <button className="btn" disabled={n.isFetching} onClick={() => setLimit(limit + 200)} data-testid="inbox-more">{t("ac_olderNotifs")}</button>}
        </div>
      )}</Loaded>
      {reading && !admin && <IssueDialog id={reading} onClose={() => nav("/inbox", { replace: true })} />}
    </Shell>
  );
}

/** A fire issue to read; the work on it belongs to the person it is assigned to. */
function IssueDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useI18n(); const nav = useNavigate(); const when = useWhen(); const eq = useEq();
  const { staff } = useAuth(); const q = useIssue(id); const photos = useIssuePhotos([id]); const stores = useStores(); const i = q.data;
  return (
    <Modal title={i ? `${t("mnt_issue")} — ${i.issue_code}` : t("mnt_issue")} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>{t("close")}</button>
        {i && staff?.role === "technician" && <button className="btn pri" onClick={() => nav(`/tech/inspect/${encodeURIComponent(i.store_code)}`)} data-testid="issue-inspect">{t("mnt_openInspect")}</button>}</>}>
      <Loaded of={[q]}>{() => i && (
        <div style={{ display: "grid", gap: 8 }} data-testid="issue-read">
          <div><b>{eq.name(i.equipment)}</b> · {stores.data?.find((s) => s.store_code === i.store_code)?.name ?? ""} <span className="code num">{i.store_code}</span></div>
          <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{i.description}</p>
          <IssuePhotos photos={photos.data?.[i.id]} />
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <span className={`pill ${i.priority === "critical" ? "p-bad" : i.priority === "low" ? "p-none" : "p-warn"}`}>{t(`pr_${i.priority}` as TKey)}</span>
            <b>{t(`is_${i.status}` as TKey)}</b> <span className="code">{when(i.created_at)}</span>
          </div>
          {i.resolution_notes && <p style={{ margin: 0, whiteSpace: "pre-wrap" }}><b>{t("resolutionNotes")}:</b> {i.resolution_notes}</p>}
        </div>
      )}</Loaded>
    </Modal>
  );
}
