import { useState } from "react";
import { TypeName } from "../../components/TypeName";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Shell } from "../../components/Shell";
import { Field, Loaded, Loading } from "../../components/ui";
import { Icon } from "../../components/icons";
import { PhotoPicker } from "../../components/Photos";
import { DraftNote, WaitingHere } from "../../components/WorkNotes";
import { useStores } from "../../lib/api";
import { useAsset } from "../../lib/maint";
import { useWorkForm } from "../../lib/useWorkForm";
import { useI18n, type TKey } from "../../lib/i18n";
import type { Asset } from "../../lib/types";
import { useDeptInfo } from "../../lib/filters";
import { useCan } from "../../lib/access";
import { useAuth } from "../../lib/auth";

/** The unit's department decides (Settings → Departments): weekly audit sheet, periodic maintenance photo, or either (?mode=). */
export default function Service() {
  const { id } = useParams(); const [sp] = useSearchParams();
  const { t } = useI18n();
  const a = useAsset(id);
  const stores = useStores(); const dinfo = useDeptInfo();
  if (!a.data) return <Shell title={t("service")}><Loaded of={[a]}>{() => null}</Loaded></Shell>;
  if (dinfo.loading) return <Shell title={t("service")}><Loading /></Shell>;
  const st = stores.data?.find((s) => s.store_code === a.data.store_code);
  const head = (
    <p className="muted" style={{ marginTop: 0, display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
      {st?.name ?? a.data.store_code} <span className="code num">{a.data.store_code}</span> · <TypeName code={a.data.type_code} />
      <Link to={`/asset/${a.data.id}`} className="btn" style={{ marginInlineStart: "auto", minHeight: 34, padding: "4px 12px" }}><Icon name="timeline" size={14} />{t("unitHistory")}</Link>
    </p>
  );
  const check = dinfo.check(a.data.category);
  if (check === "none") return <Shell title={`${t("service")} — ${a.data.label}`}>{head}<div className="banner info" role="status" data-testid="no-check">{t("mnt_noCheck")}</div></Shell>;
  const periodic = check === "periodic" || (check === "both" && sp.get("mode") === "periodic");
  return periodic
    ? <Shell title={`${t("periodicMaint")} — ${a.data.label}`}>{head}<AcForm a={a.data} storeName={st?.name} /></Shell>
    : <Shell title={`${t("mnt_weekly")} — ${a.data.label}`}>{head}<AuditForm a={a.data} storeName={st?.name} /></Shell>;
}

function AuditForm({ a, storeName }: { a: Asset; storeName?: string }) {
  const { t } = useI18n();
  const nav = useNavigate();
  const can = useCan(); const canReport = useAuth().staff?.role !== "admin" && can("faults.report");
  const form = useWorkForm("audit", a.id, { condition: null as null | "ok" | "problem", temp: "", digital: "", cleaning: "", notes: "" }, ["temp_photos", "digital_photos", "cleaning_photos"]);
  const { f, files: ph, busy } = form; const setF = form.set;
  const [tried, setTried] = useState(false);
  const errs = {
    condition: !f.condition, temp: !f.temp.trim(), digital: !f.digital.trim(), cleaning: !f.cleaning.trim(),
    notes: f.condition === "problem" && !f.notes.trim(), pTemp: ph.temp_photos.length !== 1, pDigital: ph.digital_photos.length !== 1, pClean: ph.cleaning_photos.length !== 2,
  };
  const bad = Object.values(errs).some(Boolean);
  const e = (k: keyof typeof errs, key: TKey) => (tried && errs[k] ? t(key) : undefined);
  const save = async () => {
    setTried(true);
    if (bad || busy) return;
    const r = await form.save({
      open: `/service/${a.id}?mode=weekly`, place: { label: a.label, asset: a.id, store: a.store_code, storeName },
      body: { asset_id: a.id, condition: f.condition, temp_reading: f.temp.trim(), digital_reading: f.digital.trim(), cleaning_notes: f.cleaning.trim(), notes: f.notes.trim() || null },
    });
    if (!r) return;
    form.saved(r, t(f.condition === "problem" ? "mnt_problemSaved" : "saved")); nav(`/asset/${a.id}`, { replace: true });
  };
  if (!form.ready) return <Loading />;
  return (
    <div className="grid" style={{ maxWidth: 640 }} data-testid="audit-form">
      <DraftNote form={form} />
      <WaitingHere off={!!busy} match={(i) => i.kind === "audit" && i.place.asset === a.id} />
      <section className="card glass" style={{ padding: 14 }}>
        <div className="q">{t("condition")}</div>
        <div className="chips" role="group" aria-label={t("condition")}>
          <button type="button" className="chip" aria-pressed={f.condition === "ok"} onClick={() => setF({ condition: "ok" })}>{t("condOk")}</button>
          <button type="button" className="chip c-bad" aria-pressed={f.condition === "problem"} onClick={() => setF({ condition: "problem" })}>{t("condProblem")}</button>
        </div>
        {e("condition", "condReq") && <div className="banner bad" style={{ margin: "8px 0 0" }}>{t("condReq")}</div>}
        {f.condition === "problem" && (
          <div style={{ marginTop: 10 }}>
            <Field label={t("problemNotes")} error={e("notes", "problemNotesReq")}>
              <textarea className="input" maxLength={2000} value={f.notes} onChange={(x) => setF({ notes: x.target.value })} data-testid="audit-notes" />
            </Field>
            <div className="banner warn" role="note" style={{ margin: "8px 0 0" }} data-testid="problem-note">{t(canReport ? "mnt_problemNoteCan" : "mnt_problemNote")}</div>
          </div>
        )}
      </section>
      <section className="card glass" style={{ padding: 14, display: "grid", gap: 10 }}>
        <Field label={t("fridgeTemp")} error={e("temp", "required")}>
          <input className="input num" maxLength={60} value={f.temp} onChange={(x) => setF({ temp: x.target.value })} data-testid="audit-temp" />
        </Field>
        <PhotoPicker files={ph.temp_photos} onChange={(v) => form.setFiles("temp_photos", v)} max={1} label={t("fridgeTempPhoto")} testId="audit-temp-photo" />
        {e("pTemp", "photoReq") && <div className="banner bad" style={{ margin: 0 }}>{t("photoReq")}</div>}
      </section>
      <section className="card glass" style={{ padding: 14, display: "grid", gap: 10 }}>
        <Field label={t("digitalReading")} error={e("digital", "required")}>
          <input className="input num" maxLength={60} value={f.digital} onChange={(x) => setF({ digital: x.target.value })} data-testid="audit-digital" />
        </Field>
        <PhotoPicker files={ph.digital_photos} onChange={(v) => form.setFiles("digital_photos", v)} max={1} label={t("digitalPhoto")} testId="audit-digital-photo" />
        {e("pDigital", "photoReq") && <div className="banner bad" style={{ margin: 0 }}>{t("photoReq")}</div>}
      </section>
      <section className="card glass" style={{ padding: 14, display: "grid", gap: 10 }}>
        <Field label={t("mnt_cleaning")} error={e("cleaning", "required")}>
          <textarea className="input" maxLength={2000} value={f.cleaning} onChange={(x) => setF({ cleaning: x.target.value })} data-testid="audit-cleaning" />
        </Field>
        <PhotoPicker files={ph.cleaning_photos} onChange={(v) => form.setFiles("cleaning_photos", v)} min={2} max={2} label={t("cleaningPhotos")} testId="audit-cleaning-photo" />
        {e("pClean", "twoPhotosReq") && <div className="banner bad" style={{ margin: 0 }}>{t("twoPhotosReq")}</div>}
      </section>
      <button className="btn pri lg" disabled={!!busy} onClick={save} data-testid="audit-save"><Icon name="check" size={18} />{busy ?? t("saveAudit")}</button>
    </div>
  );
}

function AcForm({ a, storeName }: { a: Asset; storeName?: string }) {
  const { t } = useI18n();
  const nav = useNavigate();
  const form = useWorkForm("periodic", a.id, { notes: "" }, ["photos"]); const { busy } = form; const files = form.files.photos; const { notes } = form.f;
  const [tried, setTried] = useState(false);
  const save = async () => {
    setTried(true);
    if (!files.length || busy) return;
    const r = await form.save({
      open: `/service/${a.id}?mode=periodic`, place: { label: a.label, asset: a.id, store: a.store_code, storeName },
      body: { asset_id: a.id, notes: notes.trim() || null },
    });
    if (!r) return;
    form.saved(r); nav(`/asset/${a.id}`, { replace: true });
  };
  if (!form.ready) return <Loading />;
  return (
    <div className="grid" style={{ maxWidth: 640 }} data-testid="ac-form">
      <DraftNote form={form} />
      <WaitingHere off={!!busy} match={(i) => i.kind === "periodic" && i.place.asset === a.id} />
      <section className="card glass" style={{ padding: 14, display: "grid", gap: 10 }}>
        <PhotoPicker files={files} onChange={(l) => form.setFiles("photos", l)} label={t("periodicPhoto")} testId="ac-photo" />
        {tried && !files.length && <div className="banner bad" style={{ margin: 0 }}>{t("photoReq")}</div>}
        <Field label={`${t("notes")} (${t("optional")})`}>
          <textarea className="input" maxLength={2000} value={notes} onChange={(x) => form.set({ notes: x.target.value })} />
        </Field>
      </section>
      <button className="btn pri lg" disabled={!!busy} onClick={save} data-testid="ac-save"><Icon name="check" size={18} />{busy ?? t("save")}</button>
    </div>
  );
}
