import { Link, useSearchParams } from "react-router-dom";
import { Shell } from "../../components/Shell";
import { Crumbs } from "../../components/Crumbs";
import { Empty, ErrorBox, Loaded, Loading } from "../../components/ui";
import { useAllNotifications, useNotificationOverview } from "../../lib/maint";
import { useStaff } from "../../lib/api";
import { useI18n, type TKey } from "../../lib/i18n";
import { useServerText } from "../../lib/useServerText";
import { useWhen } from "../maint/Faults";
import { issueLink } from "../maint/Inbox";

/** Admin: every in-app notification and whether its recipient has seen it. The app has no external channel
    (push / SMS / e-mail), so "delivered" = stored in the recipient's inbox; "not seen for 24 h" is the warning. */
export default function NotificationMonitor() {
  const { t, nf } = useI18n(); const txt = useServerText();
  const [sp, setSp] = useSearchParams();
  const recipient = sp.get("recipient");
  const days = [7, 30, 90].includes(Number(sp.get("days"))) ? Number(sp.get("days")) : 30;
  const setDays = (d: number) => { const n = new URLSearchParams(sp); n.set("days", String(d)); setSp(n); };
  const ov = useNotificationOverview(days); const all = useAllNotifications(recipient, days);
  const rows = [...new Map((all.data?.pages.flat() ?? []).map((n) => [n.id, n])).values()];
  const when = useWhen();
  // names come from the user list too: a person may have no notifications in the chosen period
  const staff = useStaff();
  const nameOf = (id: string) => ov.data?.find((r) => r.recipient_id === id)?.recipient_name ?? staff.data?.find((s) => s.id === id)?.full_name;
  return (
    <Shell title={t("notifMonitor")}>
      <Crumbs items={[{ to: "/admin", label: t("dashboard") }, { label: t("notifMonitor") }]} />
      <p className="code" style={{ marginTop: 0 }}>{t("notifMonitorHint")}</p>
      <div className="segpills" role="group" aria-label={t("period")} style={{ marginBottom: 10 }}>
        {[7, 30, 90].map((d) => <button key={d} aria-pressed={days === d} onClick={() => setDays(d)}>{nf(d)} {t("days")}</button>)}
      </div>
      {ov.isLoading ? <Loading /> : ov.error ? <ErrorBox error={ov.error} onRetry={() => ov.refetch()} /> : !ov.data?.length ? <Empty text={t("noNotifications")} /> : (
        <div className="card glass" style={{ padding: "6px 16px", marginBottom: 12 }}>
          <div className="tw"><table className="t cards" data-testid="notif-overview">
            <thead><tr><th>{t("recipient")}</th><th>{t("total")}</th><th>{t("unread")}</th><th>{t("notSeen24h")}</th><th>{t("lastRead")}</th></tr></thead>
            <tbody>{ov.data.map((r) => (
              <tr key={r.recipient_id} className="click" onClick={() => setSp({ recipient: r.recipient_id, days: String(days) })} tabIndex={0}
                onKeyDown={(e) => { if (e.key === "Enter") setSp({ recipient: r.recipient_id, days: String(days) }); }} aria-label={`${r.recipient_name}: ${r.unread} ${t("unread")}`}>
                <td><b>{r.recipient_name}</b> <span className="code">{t(`role_${r.recipient_role}` as TKey)}</span>{!r.recipient_active && <span className="pill p-none">{t("inactive")}</span>}</td>
                <td className="num" data-l={t("total")}>{nf(r.total)}</td>
                <td className="num" data-l={t("unread")}>{nf(r.unread)}</td>
                <td className="num" data-l={t("notSeen24h")}>{r.unread_over_24h > 0 ? <span className="pill p-bad">{nf(r.unread_over_24h)}</span> : "0"}</td>
                <td className="num" data-l={t("lastRead")}>{when(r.last_read_at)}</td>
              </tr>
            ))}</tbody>
          </table></div>
        </div>
      )}
      <h3 style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>{t("notifications")} {recipient && <button className="pill p-info" onClick={() => setSp({ days: String(days) })} data-testid="notif-clear" aria-label={`${t("nm_clear")}: ${nameOf(recipient) ?? t("nm_onePerson")}`}>{nameOf(recipient) ?? t("nm_onePerson")} ×</button>}</h3>
      <Loaded of={[all]}>{() => !rows.length ? <Empty text={t("noNotifications")} /> : (
        <div className="rowlist" data-testid="notif-all">
          {rows.map((n) => (
            <Link key={n.id} to={n.issue_id ? issueLink(n.store_code, true) : n.audit_id ? `/audits/${n.audit_id}` : n.fault_id ? `/faults/${n.fault_id}` : n.asset_id ? `/asset/${n.asset_id}` : "#"} className="rowitem one">
              <span className="rowhead"><b dir="auto">{txt.title(n.title)}</b><span className={`pill ${n.read_at ? "p-ok" : "p-warn"}`}>{n.read_at ? t("read") : t("unread")}</span></span>
              <span className="code">{when(n.created_at)} · {nameOf(n.recipient_id) ?? ""}</span>
            </Link>
          ))}
          {all.hasNextPage && <button className="btn" style={{ justifySelf: "center" }} disabled={all.isFetchingNextPage} onClick={() => all.fetchNextPage()} data-testid="notif-more">{all.isFetchingNextPage ? t("loading") : t("es_more")}</button>}
        </div>
      )}</Loaded>
    </Shell>
  );
}
