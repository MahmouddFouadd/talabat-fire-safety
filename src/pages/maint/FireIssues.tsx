import { useEffect } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { FireIssueCard } from "../../components/FireIssueCard";
import { Icon } from "../../components/icons";
import { Shell } from "../../components/Shell";
import { Empty, Loaded } from "../../components/ui";
import { WaitingHere } from "../../components/WorkNotes";
import { useStores } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { isOpen, useFireBranch } from "../../lib/fireIssues";
import { useI18n } from "../../lib/i18n";
import { PickStore } from "./FireReport";

/** The fire problems of one branch, for its manager and for the technician who covers it: open ones first, then what was solved lately. */
export default function FireIssues() {
  const { t } = useI18n(); const { staff } = useAuth(); const [sp] = useSearchParams(); const focus = sp.get("issue");
  const store = staff?.role === "branch_manager" ? staff.branch_code : sp.get("store");
  const q = useFireBranch(store); const stores = useStores();
  useEffect(() => { if (focus && q.data) document.getElementById(`issue-${focus}`)?.scrollIntoView({ block: "center" }); }, [focus, q.data]);
  if (!store) return <Shell title={t("fr_title")}>{staff?.role === "branch_manager" ? <div className="banner warn">{t("noBranch")}</div> : <PickStore to="/fire" />}</Shell>;
  const open = q.data?.issues.filter(isOpen) ?? []; const done = q.data?.issues.filter((i) => !isOpen(i)) ?? [];
  return (
    <Shell title={t("fr_title")} actions={q.data ? <Link className="btn pri" to={`/fire/new?store=${encodeURIComponent(store)}`} data-testid="fire-report"><Icon name="bell" size={16} />{t("fr_report")}</Link> : undefined}>
      <p className="muted" style={{ marginTop: 0 }}>{stores.data?.find((s) => s.store_code === store)?.name ?? store} <span className="code num">{store}</span></p>
      <WaitingHere match={(w) => w.kind === "fire" && w.place.store === store} />
      {q.data === undefined ? <Loaded of={[q]}>{() => null}</Loaded> : q.data === null ? <div className="banner warn">{t("fr_notReady")}</div> : <>
        {!open.length ? <Empty text={t("fr_none")} /> : (
          <section className="card glass" data-testid="fire-open">{open.map((i) => <FireIssueCard key={i.id} i={i} focus={i.id === focus} store={false} testId={`fire-${i.issue_code}`} />)}</section>
        )}
        {done.length > 0 && <>
          <h2 style={{ margin: "18px 0 8px", fontSize: 16 }}>{t("fr_done")}</h2>
          <section className="card glass" data-testid="fire-done">{done.map((i) => <FireIssueCard key={i.id} i={i} focus={i.id === focus} store={false} testId={`fire-${i.issue_code}`} />)}</section>
        </>}
      </>}
    </Shell>
  );
}
