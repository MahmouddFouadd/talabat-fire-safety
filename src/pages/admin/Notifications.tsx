import { Link, useSearchParams } from "react-router-dom";
import { Shell } from "../../components/Shell";
import { Crumbs } from "../../components/Crumbs";
import { Empty, ErrorBox, Loading } from "../../components/ui";
import { useAllNotifications, useNotificationOverview } from "../../lib/maint";
import { useI18n, type TKey } from "../../lib/i18n";
import { useWhen } from "../maint/Faults";
import { issueLink } from "../maint/Inbox";

/** Admin: every in-app notification and whether its recipient has seen it. The app has no external channel
    (push / SMS / e-mail), so "delivered" = stored in the recipient's inbox; "not seen for 24 h" is the warning. */
export default function NotificationMonitor() {
  const { t, nf } = useI18n();
  const [sp, setSp] = useSearchParams();
  const recipient = sp.get("recipient");
  const days = [7, 30, 90].includes(Number(sp.get("days"))) ? Number(sp.get("days")) : 30;
  const setDays = (d: number) => { const n = new URLSearchParams(sp); n.set("days", String(d)); setSp(n); };
  const ov = useNotificationOverview(days); const all = useAllNotifications(recipient);
  const when = useWhen();
  const who = ov.data?.find((r) => r.recipient_id === recipient);
  return (
    <Shell title={t("notifMonitor")}>
      <Crumbs items={[{ to: "/admin", label: t("dashboard") }, { label: t("notifMonitor") }]} />
      <p className="code" style={{ marginTop: 0 }}>{t("notifMonitorHint")}</p>
      <div className="segpills" role="group" aria-label={t("period")} style={{ marginBottom: 10 }}>
        {[7, 30, 90].map((d) => <button key={d} aria-pressed={days === d} onClick={() => setDays(d)}>{nf(d)} {t("days")}</button>)}
      </div>
      {ov.isLoading ? <Loading /> : ov.error ? <ErrorBox error={ov.error} /> : !ov.data?.length ? <Empty text={t("noNotifications")} /> : (
        <div className="card glass" style={{ padding: "6px 16px", marginBottom: 12 }}>
          <div className="tw"><table className="t cards" data-testid="notif-overview">
            <thead><tr><th>{t("recipient")}</th><th>{t("total")}</th><th>{t("unread")}</th><th>{t("notSeen24h")}</th><th>{t("lastRead")}</th></tr></thead>
            <tbody>{ov.data.map((r) => (
              <tr key={r.recipient_id} className="click" onClick={() => setSp({ recipient: r.recipient_id, days: String(days) })} tabIndex={0}
                onKeyDown={(e) => { if (e.key === "Enter") setSp({ recipient: r.recipient_id, days: String(days) }); }} aria-label={`${r.recipient_name}: ${r.unread} ${t("unread")}`}>
                <td><b>{r.recipient_name}</b> <span className="code">{t(`role_${r.recipient_role}` as TKey)}</span>{!r.recipient_active && <span className="pill p-none">{t("inactive")}</span>}</td>
                <td className="num">{nf(r.total)}</td>
                <td className="num">{nf(r.unread)}</td>
                <td className="num">{r.unread_over_24h > 0 ? <span className="pill p-bad">{nf(r.unread_over_24h)}</span> : "0"}</td>
                <td className="num">{when(r.last_read_at)}</td>
              </tr>
            ))}</tbody>
          </table></div>
        </div>
      )}
      <h3 style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>{t("notifications")} {who && <button className="pill p-info" onClick={() => setSp({ days: String(days) })}>{who.recipient_name} ×</button>}</h3>
      {all.isLoading ? <Loading /> : all.error ? <ErrorBox error={all.error} /> : !all.data?.length ? <Empty text={t("noNotifications")} /> : (
        <div className="rowlist" data-testid="notif-all">
          {all.data.map((n) => (
            <Link key={n.id} to={n.issue_id ? issueLink(n.store_code, true) : n.audit_id ? `/audits/${n.audit_id}` : n.fault_id ? `/faults/${n.fault_id}` : n.asset_id ? `/asset/${n.asset_id}` : "#"} className="rowitem">
              <span style={{ minWidth: 0 }}><b>{n.title}</b><br /><span className="code">{when(n.created_at)} · {ov.data?.find((r) => r.recipient_id === n.recipient_id)?.recipient_name ?? ""}</span></span>
              <span className={`pill ${n.read_at ? "p-ok" : "p-warn"}`}>{n.read_at ? t("read") : t("unread")}</span>
            </Link>
          ))}
        </div>
      )}
    </Shell>
  );
}
