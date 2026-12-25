import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Shell } from "../../components/Shell";
import { Empty, Loaded, StatusPill } from "../../components/ui";
import { useStoreEquipment, useStoreItems, useStoreStatus } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useI18n } from "../../lib/i18n";
import { drafts } from "../../lib/offline";
import { WaitingList } from "../../components/OutboxBar";
import { useOutbox } from "../../lib/outbox";
import { PinDialog, usePinStatus } from "../../components/PinDialog";
import { EqIcon, useEq } from "../../components/EqIcon";
import type { StoreStatus } from "../../lib/types";

const ORDER: Record<StoreStatus, number> = { overdue: 0, never: 1, pending: 2, issues: 3, ok: 4 };

export default function MyStores() {
  const { t, nf, df } = useI18n();
  const { staff } = useAuth(); const nav = useNavigate();
  const st = useStoreStatus(); const eq = useStoreEquipment(); const sItems = useStoreItems(); const eqm = useEq();
  const pinStatus = usePinStatus();
  const [pinOpen, setPinOpen] = useState(false);
  const [pinLater, setPinLater] = useState(() => localStorage.getItem(`fs-pin-later-${staff?.id}`) === "1");
  // filter in the URL (?f=todo|late|issues|ok) so "back" from an inspection keeps it
  const [sp, setSp] = useSearchParams();
  const filter = (["todo", "late", "issues", "ok"].includes(sp.get("f") ?? "") ? sp.get("f") : "all") as "all" | "todo" | "late" | "issues" | "ok";
  const setFilter = (f: typeof filter) => setSp(f === "all" ? {} : { f }, { replace: true });
  const { items: outbox, work } = useOutbox(); const [draftStores, setDraftStores] = useState<Map<string, number>>(new Map());

  // The database (RLS) already returns exactly the stores this technician may work on —
  // assigned ones, plus the whole zone when the admin enabled "zone" scope.
  const mine = useMemo(() => (st.data ?? []).filter((s) => s.active && (staff?.role === "technician" || s.assigned_tech_id === staff?.id))
    .sort((a, b) => ORDER[a.status] - ORDER[b.status]), [st.data, staff]);
  const count = (k: StoreStatus) => mine.filter((s) => s.status === k).length;

  async function refreshLocal() {
    if (!staff) return;
    const ds = new Map<string, number>();
    for (const s of mine) { const d = await drafts.get(staff.id, s.store_code); if (d) ds.set(s.store_code, d.updatedAt); }
    setDraftStores(ds);
  }
  useEffect(() => { refreshLocal().catch(() => undefined); }, [staff, mine.length, outbox]);
  const late = count("overdue") + count("never"); const todo = late + count("pending");
  const shown = mine.filter((s) => filter === "all" || (filter === "todo" ? ["overdue", "never", "pending"] : filter === "late" ? ["overdue", "never"] : [filter]).includes(s.status));

  /** "—" until the stores are really loaded */
  const num = (n: number) => (st.data ? nf(n) : "—");

  return (
    <Shell title={`${t("myStores")} (${num(mine.length)})`}>
      {!navigator.onLine && <div className="banner warn">{t("offline")}</div>}
      {outbox.length + work.length > 0 && (
        <div className="card glass" style={{ marginBottom: 16 }}>
          <WaitingList />
        </div>
      )}
      {pinStatus.data && !pinStatus.data.has_pin && !pinLater && (
        <div className="banner info" style={{ justifyContent: "space-between" }}>
          <span><b>{t("pinSetup")}</b> — {t("pinSetupHint")}</span>
          <span style={{ display: "flex", gap: 8 }}>
            <button className="btn" onClick={() => { localStorage.setItem(`fs-pin-later-${staff?.id}`, "1"); setPinLater(true); }}>{t("later")}</button>
            <button className="btn pri" onClick={() => setPinOpen(true)}>{t("pin")}</button>
          </span>
        </div>
      )}
      {pinOpen && <PinDialog onClose={() => setPinOpen(false)} />}
      <section className="hero-card" style={{ marginBottom: 16, display: "flex", gap: 18, alignItems: "center", flexWrap: "wrap" }}>
        <div className="gauge" style={{ ["--p" as string]: mine.length ? Math.round(((count("ok") + count("issues")) / mine.length) * 100) : 0 }}>
          <div><b className="num">{num(count("ok") + count("issues"))}</b><span className="code">{t("of")} {num(mine.length)}</span></div>
        </div>
        <div style={{ flex: "1 1 180px", minWidth: 0, display: "grid", gap: 10 }}>
          <div><span className="code">{t("hello")}</span><div style={{ fontSize: 22, fontWeight: 600 }}>{staff?.full_name}</div>
            <span className="code">{t("thisWeek")} · {t("doneOf")} {num(count("ok") + count("issues"))}/{num(mine.length)}</span></div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button className="hero-chip" onClick={() => setFilter("late")} data-testid="chip-overdue"><i className="dot d-overdue" /><b className="num">{num(late)}</b>{t("st_overdue")}</button>
            <button className="hero-chip" onClick={() => setFilter("todo")} data-testid="chip-todo"><i className="dot d-pending" /><b className="num">{num(todo)}</b>{t("pendingShort")}</button>
            <button className="hero-chip" onClick={() => setFilter("issues")} data-testid="chip-issues"><i className="dot d-issues" /><b className="num">{num(count("issues"))}</b>{t("st_issues")}</button>
          </div>
        </div>
      </section>
      <div className="segpills" role="group" aria-label={t("status")} style={{ marginBottom: 12 }}>
        {([["all", t("allStores"), mine.length], ["todo", t("pendingShort"), todo], ["late", t("st_overdue"), late], ["issues", t("st_issues"), count("issues")], ["ok", t("st_ok"), count("ok")]] as const).map(([k, label, n]) => (
          <button key={k} aria-pressed={filter === k} onClick={() => setFilter(k)}>{label} <b className="num">{num(n)}</b></button>
        ))}
      </div>
      {!st.data ? <Loaded of={[st]}>{() => null}</Loaded> : mine.length === 0 ? <Empty /> : shown.length === 0 ? <Empty text={t("fi_noneFilter")} /> : (
        <div className="storelist">
          {!eq.data && <div style={{ gridColumn: "1 / -1" }}><Loaded of={[eq]}>{() => null}</Loaded></div>}
          {shown.map((s) => {
            const b = eq.data?.find((e) => e.store_code === s.store_code);
            const done = s.status === "ok" || s.status === "issues";
            const queued = outbox.some((o) => o.payload.store_code === s.store_code);
            return (
              <article key={s.store_code} className="sc glass">
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "flex-start" }}>
                  <div><h3 style={{ margin: 0, fontSize: 16 }}>{s.name}</h3><div className="code num">{s.store_code} · {t("lastInspection")} {df(s.last_date)}</div></div>
                  <StatusPill s={s.status} />
                </div>
                {b ? <div className="eq num">{([["p6", b.p6_qty], ["co2", b.co2_qty], ["fs", b.fs_qty], ["hc", b.hc_total]] as const).map(([c, q]) => <span key={c} title={t(`eq_${c}`)}><EqIcon code={c} size={16} />{nf(q)}</span>)}
                  {(sItems.data ?? []).filter((i) => i.store_code === s.store_code && i.qty > 0 && eqm.types.some((x) => x.code === i.type_code && x.active)).map((i) => (
                    <span key={i.type_code} title={eqm.name(i.type_code)}><EqIcon code={i.type_code} icon={eqm.icon(i.type_code)} size={16} />{eqm.types.find((x) => x.code === i.type_code)?.kind === "check" ? "✓" : nf(i.qty)}</span>))}</div>
                  : eq.data ? <div className="code" style={{ color: "var(--alarm)" }}>{t("noBaseTech")}</div> : null}
                {s.open_issues > 0 && <Link className="code" to={`/fire?store=${encodeURIComponent(s.store_code)}`} style={{ display: "inline-flex", alignItems: "center", minHeight: 44 }}>{t("openIssues")}: {nf(s.open_issues)}</Link>}
                {!done && !queued && draftStores.has(s.store_code) && <div className="code">{t("fi_draftOn")} {df(new Date(draftStores.get(s.store_code)!).toISOString(), true)}</div>}
                <button className={`btn lg ${done || queued ? "" : "pri"}`} disabled={done || queued || !b} onClick={() => nav(`/tech/inspect/${encodeURIComponent(s.store_code)}`)}>
                  {queued ? t("pendingSync") : done ? t("doneWeek") : draftStores.has(s.store_code) ? t("continueDraft") : t("startInspection")}
                </button>
                <button className="btn" onClick={() => nav(`/fire/new?store=${encodeURIComponent(s.store_code)}`)} data-testid={`fire-report-${s.store_code}`}>{t("fr_report")}</button>
              </article>
            );
          })}
        </div>
      )}
    </Shell>
  );
}
