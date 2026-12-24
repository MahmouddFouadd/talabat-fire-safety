import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useI18n } from "../lib/i18n";
import { BUILTIN_PERMS, useMyAccess } from "../lib/access";
import { useAuth } from "../lib/auth";
import { errorText } from "../lib/errors";
import { refused, removeOutbox, type OutboxItem } from "../lib/offline";
import { useOutbox } from "../lib/outbox";
import { SCREENS, mayOpen } from "../lib/screens";
import { Modal, useConfirm } from "./ui";

/** How many inspections still wait on this device, on every screen ("My stores" shows the full list instead). */
export function OutboxBar() {
  const { t, nf } = useI18n(); const { items, syncing } = useOutbox(); const { pathname } = useLocation();
  const { staff } = useAuth(); const access = useMyAccess(); const [open, setOpen] = useState(false);
  const builtin = BUILTIN_PERMS[staff?.role ?? ""] ?? []; const mine = !!staff && mayOpen(SCREENS["/tech"], staff.role, access.data?.perms ?? builtin, builtin);
  if (!items.length || pathname === "/tech") return null;
  const bad = items.some(refused);
  return (
    <div className={`banner ${bad ? "bad" : "warn"}`} role="status" data-testid="outbox-bar">
      <span style={{ flex: "1 1 200px" }}><b>{t("fi_waitingCount")}: {nf(items.length)}</b> — {syncing ? t("submitting") : t(bad ? "fi_waitingRefused" : "fi_waitingHint")}</span>
      {mine ? <Link className="btn" to="/tech">{t("fi_waitingOpen")}</Link> : <button className="btn" onClick={() => setOpen(true)} data-testid="outbox-open">{t("fi_waitingOpen")}</button>}
      {/* somebody whose role changed cannot open "My stores", but must still see and clear what waits here */}
      {open && <Modal title={t("pendingSync")} onClose={() => setOpen(false)} footer={<button className="btn" onClick={() => setOpen(false)}>{t("close")}</button>}><WaitingList /></Modal>}
    </div>
  );
}

/** The waiting inspections: send now, the reason of a refusal, and delete. */
export function WaitingList() {
  const { t, nf, df, lang } = useI18n(); const { items, syncing, sync } = useOutbox(); const { ask, node } = useConfirm();
  async function discard(o: OutboxItem) {
    if (await ask(`${t("fi_queuedDeleteAsk")} (${o.storeName} — ${df(new Date(o.queuedAt).toISOString(), true)})`, true)) await removeOutbox(o.payload.client_id);
  }
  return (
    <>
      {node}
      <h3 className="ttl">{t("pendingSync")} ({nf(items.length)})<small><button className="btn pri" disabled={syncing || !navigator.onLine} onClick={() => sync()}>{t(syncing ? "submitting" : "syncNow")}</button></small></h3>
      {items.map((o) => (
        <div key={o.payload.client_id} className="issue" style={{ display: "flex", flexWrap: "wrap" }}>
          <div style={{ flex: "1 1 190px", minWidth: 0 }}><h4>{o.storeName}</h4><div className="meta">{df(new Date(o.queuedAt).toISOString(), true)}{o.lastError && <span style={{ color: "var(--alarm)" }}> · {errorText(new Error(o.lastError), lang)}</span>}</div></div>
          {refused(o) && <button className="btn danger" disabled={syncing} onClick={() => discard(o)} data-testid="queued-delete">{t("discardQueued")}</button>}
        </div>
      ))}
    </>
  );
}
