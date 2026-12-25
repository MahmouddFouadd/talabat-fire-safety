import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { EqIcon, useEq } from "../../components/EqIcon";
import { Icon } from "../../components/icons";
import { PhotoPicker } from "../../components/Photos";
import { Shell } from "../../components/Shell";
import { Empty, Field, Loaded, Loading } from "../../components/ui";
import { DraftNote, WaitingHere } from "../../components/WorkNotes";
import { useStores } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { isOpen, useFireBranch } from "../../lib/fireIssues";
import { useI18n } from "../../lib/i18n";
import { useServerText } from "../../lib/useServerText";
import { useWorkForm } from "../../lib/useWorkForm";

export function PickStore({ to }: { to: string }) {
  const { t } = useI18n(); const stores = useStores();
  return (
    <Loaded of={[stores]}>{() => !(stores.data ?? []).length ? <Empty /> : (
      <div className="rowlist" data-testid="report-pick-store">
        <p className="muted" style={{ margin: 0 }}>{t("ac_pickBranch")}</p>
        {(stores.data ?? []).filter((s) => s.active).map((s) => (
          <Link key={s.store_code} className="rowitem" to={`${to}?store=${encodeURIComponent(s.store_code)}`}><b>{s.name}</b><span className="code num">{s.store_code}</span></Link>
        ))}
      </div>
    )}</Loaded>
  );
}

/** A fire problem found between two inspections: equipment → the same problem or another one → what is wrong → photo → send. */
export default function FireReport() {
  const { t } = useI18n(); const { staff } = useAuth(); const [sp] = useSearchParams(); const nav = useNavigate(); const eqm = useEq(); const txt = useServerText();
  const store = staff?.role === "branch_manager" ? staff.branch_code : sp.get("store");
  const q = useFireBranch(store); const stores = useStores(); const branch = stores.data?.find((s) => s.store_code === store);
  /** same: the id of the open issue, "new", or "" while not chosen */
  const form = useWorkForm("fire", store ?? undefined, { eq: "", same: "", desc: "", urgent: false }, ["photos"]);
  const { eq, same, desc, urgent } = form.f; const files = form.files.photos; const { busy } = form;
  const [tried, setTried] = useState(false);

  const title = t("fr_report");
  if (!store) return <Shell title={title}>{staff?.role === "branch_manager" ? <div className="banner warn">{t("noBranch")}</div> : <PickStore to="/fire/new" />}</Shell>;
  if (q.data === undefined || !stores.data) return <Shell title={title}><Loaded of={[q, stores]}>{() => null}</Loaded></Shell>;
  if (q.data === null) return <Shell title={title}><div className="banner warn">{t("fr_notReady")}</div></Shell>;
  if (!form.ready) return <Shell title={title}><Loading /></Shell>;

  const open = q.data.issues.filter((i) => isOpen(i) && i.equipment === eq);
  // solved while the form was open: nothing to add to any more
  const chosen = same === "new" || open.some((i) => i.id === same) ? same : "";
  const missing = !eq || (open.length > 0 && !chosen) || !desc.trim() || !files.length;
  async function send() {
    setTried(true);
    if (missing || busy) return;
    const r = await form.save({
      open: `/fire/new?store=${encodeURIComponent(store!)}`, place: { label: eqm.name(eq), store: store!, storeName: branch?.name },
      body: { store_code: store, equipment: eq, description: desc.trim(), urgent, issue_id: chosen && chosen !== "new" ? chosen : null },
    });
    if (!r) return;
    form.saved(r, "sent" in r ? `${t((r.sent as { same?: boolean }).same ? "fr_added" : "fr_sent")} · ${r.sent.code}` : undefined);
    nav(`/fire?store=${encodeURIComponent(store!)}${"sent" in r ? `&issue=${r.sent.id}` : ""}`, { replace: true });
  }

  return (
    <Shell title={title}>
      <p className="muted" style={{ marginTop: 0 }}>{branch?.name ?? store} <span className="code num">{store}</span></p>
      {!q.data.equipment.length ? <Empty text={t("fr_noType")} /> : (
        <div className="grid" style={{ maxWidth: 640 }}>
          <DraftNote form={form} />
          <WaitingHere off={!!busy} match={(i) => i.kind === "fire" && i.place.store === store} />
          <section className="card glass" style={{ padding: 14 }}>
            <div className="q">1. {t("fr_what")}</div>
            <div className="chips" role="group" aria-label={t("fr_what")} data-testid="fire-eq">
              {q.data.equipment.map((c) => (
                <button key={c} type="button" className="chip" aria-pressed={eq === c} data-testid={`fire-eq-${c}`} onClick={() => form.set({ eq: c, same: "" })}><EqIcon code={c} icon={eqm.icon(c)} size={18} /> {eqm.name(c)}</button>
              ))}
            </div>
            {tried && !eq && <div className="banner bad" style={{ margin: "8px 0 0" }}>{t("fr_what")}</div>}
          </section>
          {open.length > 0 && (
            <section className="card glass" style={{ padding: 14, display: "grid", gap: 8 }} role="radiogroup" aria-label={t("fr_isSame")} data-testid="fire-same">
              <div className="q" style={{ margin: 0 }}>{t("fr_isSame")}</div>
              {open.map((i) => (
                <button key={i.id} type="button" role="radio" aria-checked={chosen === i.id} className="chip" aria-pressed={chosen === i.id} style={{ textAlign: "start", whiteSpace: "normal", justifyContent: "flex-start" }} onClick={() => form.set({ same: i.id })}>
                  <span style={{ minWidth: 0 }}><b>{t("fr_same")}</b><br />{txt.issue(i.description)} <span className="code num">{i.issue_code}</span></span></button>
              ))}
              <button type="button" role="radio" aria-checked={chosen === "new"} className="chip" aria-pressed={chosen === "new"} style={{ justifyContent: "flex-start" }} onClick={() => form.set({ same: "new" })}><b>{t("fr_other")}</b></button>
              {tried && !chosen && <div className="banner bad" style={{ margin: 0 }}>{t("fr_choose")}</div>}
            </section>
          )}
          {eq && (
            <section className="card glass" style={{ padding: 14, display: "grid", gap: 10 }}>
              <div className="q" style={{ margin: 0 }}>2. {t("faultDetails")}</div>
              <Field label={t("faultDesc")} error={tried && !desc.trim() ? t("faultDescReq") : undefined}>
                <textarea className="input" maxLength={2000} value={desc} onChange={(e) => form.set({ desc: e.target.value })} placeholder={t("fr_descPh")} data-testid="fire-desc" />
              </Field>
              <PhotoPicker files={files} onChange={(l) => form.setFiles("photos", l)} label={t("fr_photo")} testId="fire-photos" />
              {tried && files.length === 0 && <div className="banner bad" style={{ margin: 0 }}>{t("photoReq")}</div>}
              <label className="check" style={{ display: "flex", gap: 10, alignItems: "center", minHeight: 44 }}><input type="checkbox" checked={urgent} onChange={(e) => form.set({ urgent: e.target.checked })} data-testid="fire-urgent" /> {t("fr_urgent")}</label>
            </section>
          )}
          <button className="btn pri lg" disabled={!!busy} onClick={send} data-testid="fire-send"><Icon name="bell" size={18} />{busy ?? t("fr_send")}</button>
          <p className="code" style={{ margin: 0 }}>{t("fr_goesTo")}</p>
        </div>
      )}
    </Shell>
  );
}
