import type { ReactNode } from "react";
import { PhotoStrip } from "./Photos";
import { EqIcon, useEq } from "./EqIcon";
import type { IssuePhoto, MyIssue } from "../lib/fireIssues";
import { useI18n, type TKey } from "../lib/i18n";
import { useServerText } from "../lib/useServerText";

export function IssuePhotos({ photos }: { photos?: IssuePhoto[] }) {
  const { t } = useI18n(); const of = (s: IssuePhoto["slot"]) => (photos ?? []).filter((p) => p.slot === s).map((p) => p.path);
  return (
    <>
      <PhotoStrip paths={of("report")} label={t("fr_photos")} />
      {of("repair").length > 0 && <><div className="code" style={{ marginTop: 6 }}>{t("fr_repairPhotos")}</div><PhotoStrip paths={of("repair")} label={t("fr_repairPhotos")} /></>}
    </>
  );
}
export function SeenAgain({ n }: { n?: number }) {
  const { t, nf } = useI18n();
  return n && n > 1 ? <span className="pill p-warn" data-testid="seen-again">{t("fr_seen")} {nf(n)} {t("fr_times")}</span> : null;
}

/** One fire issue to a person who works on it or follows it: what, how bad, its photos and its history. */
export function FireIssueCard({ i, focus, testId, store = true, children }: { i: MyIssue; focus?: boolean; testId: string; /** false: the screen is of one branch */ store?: boolean; children?: ReactNode }) {
  const { t, df, dir } = useI18n(); const eqm = useEq(); const txt = useServerText();
  return (
    <div className="issue" id={`issue-${i.id}`} data-testid={testId} style={focus ? { background: "var(--surface)", borderRadius: 14, paddingInline: 10 } : undefined}>
      <div className={`prio pr-${i.priority}`}><EqIcon code={i.equipment} icon={eqm.icon(i.equipment)} size={22} /></div>
      <div style={{ minWidth: 0 }}>
        <h4>{eqm.name(i.equipment)}{store && <> — {i.store_name} <span className="code num">({i.store_code})</span></>}</h4>
        <p style={{ whiteSpace: "pre-wrap" }}>{txt.issue(i.description)}</p>
        <div className="meta num"><span className={`pill ${i.priority === "critical" ? "p-bad" : i.priority === "low" ? "p-none" : "p-warn"}`}>{t(`pr_${i.priority}` as TKey)}</span> <SeenAgain n={i.seen_count} /> <b>{t(`is_${i.status}` as TKey)}</b> · {i.issue_code} · {t("createdAt")} {df(i.created_at)}
          {i.reporter && <> · {t("fr_by")} {i.reporter}</>}{!store && i.assignee && <> · {t("fr_with")} {i.assignee}</>}</div>
        <IssuePhotos photos={i.photos} />
        {i.resolution_notes && <p style={{ marginTop: 6 }}><b>{t("resolutionNotes")}:</b> {i.resolution_notes}</p>}
        {i.events.length > 0 && (
          <details style={{ marginTop: 6 }}>
            <summary className="code">{t("issueHistory")} ({i.events.length})</summary>
            <ul className="code" style={{ margin: "6px 0 0" }}>
              {i.events.map((e) => <li key={e.id}>{df(e.at, true)} · {e.from_status && e.from_status !== e.to_status ? `${t(`is_${e.from_status}` as TKey)} ${dir === "rtl" ? "←" : "→"} ` : ""}{t(`is_${e.to_status}` as TKey)}{e.by ? ` · ${e.by}` : ""}{e.note ? ` — ${txt.issue(e.note)}` : ""}</li>)}
            </ul>
          </details>
        )}
      </div>
      {children}
    </div>
  );
}
