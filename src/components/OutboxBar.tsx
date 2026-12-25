import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useI18n } from "../lib/i18n";
import { BUILTIN_PERMS, useMyAccess } from "../lib/access";
import { useAuth } from "../lib/auth";
import { useOldData } from "../lib/deviceCache";
import { errorText } from "../lib/errors";
import { refused, removeOutbox, type OutboxItem } from "../lib/offline";
import { useOutbox } from "../lib/outbox";
import { SCREENS, mayOpen } from "../lib/screens";
import { askReopen, canReopen, isStuck, removeWork, type WorkItem } from "../lib/work";
import { Modal, useConfirm, useToast } from "./ui";
import { kindName } from "./WorkNotes";

/** The screen shows what this device kept, because the server does not answer. */
export function OldDataBar() {
  const { t, df } = useI18n(); const at = useOldData();
  if (!at) return null;
  return <div className="banner warn" role="status" data-testid="old-data"><span><b>{t("wk_old")}</b> <span className="num">{df(new Date(at).toISOString(), true)}</span></span></div>;
}

/** How much work still waits on this device, on every screen ("My stores" shows the full list instead). */
export function OutboxBar() {
  const { t, nf } = useI18n(); const { items, work, syncing } = useOutbox(); const { pathname } = useLocation();
  const { staff } = useAuth(); const access = useMyAccess(); const [open, setOpen] = useState(false);
  const builtin = BUILTIN_PERMS[staff?.role ?? ""] ?? []; const mine = !!staff && mayOpen(SCREENS["/tech"], staff.role, access.data?.perms ?? builtin, builtin);
  const n = items.length + work.length;
  if (!n || pathname === "/tech") return null;
  const bad = items.some(refused) || work.some((w) => w.refused);
  const text = work.length ? (bad ? "wk_waitingRefused" : "wk_waitingHint") : bad ? "fi_waitingRefused" : "fi_waitingHint";
  return (
    <div className={`banner ${bad ? "bad" : "warn"}`} role="status" data-testid="outbox-bar">
      <span style={{ flex: "1 1 150px" }}><b>{t(work.length ? "wk_waitingCount" : "fi_waitingCount")}: {nf(n)}</b> — {syncing ? t("submitting") : t(text)}</span>
      {mine && !work.length ? <Link className="btn" to="/tech">{t("fi_waitingOpen")}</Link> : <button className="btn" onClick={() => setOpen(true)} data-testid="outbox-open">{t("fi_waitingOpen")}</button>}
      {/* somebody whose role changed cannot open "My stores", but must still see and clear what waits here */}
      {open && <Modal title={`${t("pendingSync")} (${nf(n)})`} onClose={() => setOpen(false)} dirty={false} footer={<button className="btn" onClick={() => setOpen(false)}>{t("close")}</button>}><WaitingList inDialog onLeave={() => setOpen(false)} /></Modal>}
    </div>
  );
}

/** Everything that waits: send now, the reason of a refusal, open again, and delete. */
export function WaitingList({ onLeave, inDialog }: { onLeave?: () => void; inDialog?: boolean }) {
  const { t, nf, df } = useI18n(); const { items, work, syncing, sync } = useOutbox(); const { ask, node } = useConfirm(); const toast = useToast(); const nav = useNavigate();
  async function discard(o: OutboxItem) {
    if (await ask(`${t("fi_queuedDeleteAsk")} (${o.storeName} — ${df(new Date(o.queuedAt).toISOString(), true)})`, true)) await removeOutbox(o.payload.client_id);
  }
  async function discardWork(w: WorkItem) {
    if (await ask(`${t(w.refused ? "wk_deleteAsk" : "wk_deleteStuck")} (${kindName(t, w.kind)} — ${w.place.label})`, true)) await removeWork(w);
  }
  async function open(w: WorkItem) {
    if (await askReopen(w).catch(() => false)) { onLeave?.(); nav(w.open); } else toast(t("wk_openFirst"), "bad");
  }
  const count = (w: WorkItem) => Object.values(w.photos).reduce((n, l) => n + l.length, 0);
  const now = <button className="btn pri" disabled={syncing} onClick={() => sync()} data-testid="sync-now">{t(syncing ? "submitting" : "syncNow")}</button>;
  return (
    <>
      {node}
      {inDialog ? now : <h3 className="ttl">{t("pendingSync")} ({nf(items.length + work.length)})<small>{now}</small></h3>}
      {items.map((o) => (
        <div key={o.payload.client_id} className="issue" style={{ display: "flex", flexWrap: "wrap" }}>
          <Row title={o.storeName} meta={df(new Date(o.queuedAt).toISOString(), true)} error={o.lastError} />
          {refused(o) && <button className="btn danger" disabled={syncing} onClick={() => discard(o)} data-testid="queued-delete">{t("discardQueued")}</button>}
        </div>
      ))}
      {work.map((w, i) => (
        <div key={w.id} className="issue" style={{ display: "flex", flexWrap: "wrap" }} data-testid={`waiting-${w.kind}`}>
          <Row title={`${kindName(t, w.kind)} — ${w.place.label}`} error={w.lastError}
            meta={[w.place.storeName, df(new Date(w.queuedAt).toISOString(), true), count(w) ? `${nf(count(w))} ${t("wk_photos")}` : "", !w.refused && work.slice(0, i).some((x) => x.group === w.group && x.refused) ? t("wk_first") : ""].filter(Boolean).join(" · ")} />
          {canReopen(w) && <button className="btn" disabled={syncing} onClick={() => open(w)} data-testid="waiting-open">{t("wk_open")}</button>}
          {(w.refused || isStuck(w)) && <button className="btn danger" disabled={syncing} onClick={() => discardWork(w)} data-testid="waiting-delete">{t("wk_delete")}</button>}
        </div>
      ))}
    </>
  );
}
function Row({ title, meta, error }: { title: string; meta: string; error?: string }) {
  const { lang } = useI18n();
  return <div style={{ flex: "1 1 190px", minWidth: 0 }}><h4>{title}</h4><div className="meta">{meta}{error && <span style={{ color: "var(--alarm)" }}> · {errorText(new Error(error), lang)}</span>}</div></div>;
}
