import type { WorkItem, WorkKind } from "../lib/work";
import { useI18n, type TKey } from "../lib/i18n";
import { useOutbox } from "../lib/outbox";
import { useConfirm } from "./ui";

/** "What you wrote here before was restored", with a button to throw it away. */
export function DraftNote({ form }: { form: { restoredAt: number | null; busy: string | null; discard: () => Promise<void> } }) {
  const { t, df } = useI18n(); const { ask, node } = useConfirm();
  if (!form.restoredAt) return null;
  return (
    <div className="banner info" style={{ margin: 0 }} data-testid="draft-restored">
      {node}<span>{t("wk_restored")} <span className="code">({df(new Date(form.restoredAt).toISOString(), true)})</span></span>
      <button type="button" className="btn" disabled={!!form.busy} data-testid="draft-discard" onClick={async () => { if (await ask(t("wk_discardAsk"), true)) await form.discard(); }}>{t("wk_discard")}</button>
    </div>
  );
}

/** Work already saved for this very thing (a fault, a unit) that has not reached the server: so it is not entered twice. */
export function WaitingHere({ match, off }: { match: (i: WorkItem) => boolean; /** this form is sending it right now */ off?: boolean }) {
  const { t, df } = useI18n(); const here = useOutbox().work.filter(match);
  if (off || !here.length) return null;
  return (
    <div className="banner warn" role="status" style={{ margin: 0 }} data-testid="waiting-here">
      <span><b>{t("wk_here")}</b><br />{here.map((i) => `${kindName(t, i.kind)} (${df(new Date(i.queuedAt).toISOString(), true)})`).join(" · ")}</span>
    </div>
  );
}
export const kindName = (t: (k: TKey) => string, k: WorkKind) => t(`wk_${k}` as TKey);
