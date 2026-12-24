import { useNavigate } from "react-router-dom";
import { Shell } from "../../components/Shell";
import { Empty, ErrorBox, Loading } from "../../components/ui";
import { Icon } from "../../components/icons";
import { useMarkRead, useNotifications } from "../../lib/maint";
import { useMyIssues } from "../../lib/fireIssues";
import { useI18n } from "../../lib/i18n";
import { useAuth } from "../../lib/auth";
import { useWhen } from "./Faults";

/** Where a fire-safety issue notification opens: the admin's issue list for that branch, the assignee's own issue, or
    (a technician who only covers the branch) the inspection of it. */
export const issueLink = (store: string | null, admin: boolean, mine = "") =>
  mine ? `/my-issues?issue=${mine}` : admin ? `/admin/issues${store ? `?status=&store=${encodeURIComponent(store)}` : ""}` : store ? `/tech/inspect/${encodeURIComponent(store)}` : "/tech";

/** Persistent notification history (read ones stay). */
export default function Inbox() {
  const { t } = useI18n();
  const { staff } = useAuth();
  const n = useNotifications(staff?.id);
  const mark = useMarkRead();
  const admin = staff?.role === "admin";
  const issues = useMyIssues(!admin && (n.data ?? []).some((x) => x.issue_id));
  /** the issue id when it is assigned to this person; other roles have no inspection screen, so they always go to their list */
  const mineOf = (id: string) => (!admin && (staff?.role !== "technician" || issues.data?.some((i) => i.id === id)) ? id : "");
  const nav = useNavigate();
  async function openIssue(store: string | null, id: string) {
    let mine = mineOf(id);
    // assigned a moment ago: the saved list may not have it yet
    if (!mine && !admin && navigator.onLine) mine = (await issues.refetch()).data?.some((i) => i.id === id) ? id : "";
    nav(issueLink(store, admin, mine));
  }
  const when = useWhen();
  const unread = (n.data ?? []).filter((x) => !x.read_at).length;
  return (
    <Shell title={t("notifications")}
      actions={unread > 0 ? <button className="btn" disabled={mark.isPending} onClick={() => mark.mutate(null)}>{t("markAllRead")}</button> : undefined}>
      {n.isLoading ? <Loading /> : n.error ? <ErrorBox error={n.error} onRetry={() => n.refetch()} /> : !n.data?.length ? <Empty text={t("noNotifications")} /> : (
        <div className="rowlist" data-testid="inbox">
          {n.data.map((x) => (
            <button key={x.id} className={`notif ${x.read_at ? "" : "unread"}`}
              onClick={() => { if (!x.read_at) mark.mutate([x.id]); if (x.issue_id) void openIssue(x.store_code, x.issue_id); else if (x.audit_id) nav(`/audits/${x.audit_id}`); else if (x.fault_id) nav(`/faults/${x.fault_id}`); else if (x.asset_id) nav(`/asset/${x.asset_id}`); }}>
              <Icon name="bell" size={18} />
              <span style={{ minWidth: 0, flex: 1 }}>
                <b>{x.title}</b>
                <pre>{x.body}</pre>
                <span className="code">{when(x.created_at)}{x.read_at ? "" : ` · ${t("unread")}`}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </Shell>
  );
}
