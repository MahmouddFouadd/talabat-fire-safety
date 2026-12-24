import { useState } from "react";
import { TypeName } from "../../components/TypeName";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Shell } from "../../components/Shell";
import { Field, Loaded, Loading, useErrorToast, useToast } from "../../components/ui";
import { Icon } from "../../components/icons";
import { PhotoPicker } from "../../components/Photos";
import { useStores } from "../../lib/api";
import { useAsset, useServiceMutations } from "../../lib/maint";
import { discardPhotos, uploadPhotos } from "../../lib/photos";
import { printOf, useSentOnce } from "../../lib/sentOnce";
import { errorCode } from "../../lib/errors";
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
    ? <Shell title={`${t("periodicMaint")} — ${a.data.label}`}>{head}<AcForm a={a.data} /></Shell>
    : <Shell title={`${t("mnt_weekly")} — ${a.data.label}`}>{head}<AuditForm a={a.data} /></Shell>;
}

function useUploadSubmit() {
  const { t, nf } = useI18n();
  const [busy, setBusy] = useState<string | null>(null);
  const run = async <T,>(a: Asset, groups: File[][], send: (paths: string[][]) => Promise<T>) => {
    const all: string[] = [];
    try {
      const total = groups.reduce((n, g) => n + g.length, 0); let done = 0;
      const out: string[][] = [];
      setBusy(t("uploading"));
      for (const g of groups) {
        const p = await uploadPhotos(a.store_code, a.id, g, () => { done += 1; setBusy(`${t("uploading")} ${nf(done)}/${nf(total)}`); });
        all.push(...p); out.push(p);
      }
      setBusy(t("sending"));
      return await send(out);
    } catch (e) { if (errorCode(e) !== "NETWORK") await discardPhotos(all); throw e; } finally { setBusy(null); }
  };
  return { busy, run };
}

function AuditForm({ a }: { a: Asset }) {
  const { t } = useI18n();
  const nav = useNavigate(); const toast = useToast(); const err = useErrorToast();
  const { audit } = useServiceMutations();
  const can = useCan(); const canReport = useAuth().staff?.role !== "admin" && can("faults.report");
  const { busy, run } = useUploadSubmit();
  const once = useSentOnce(); const [first, setFirst] = useState(false);
  const [f, setF] = useState({ condition: null as null | "ok" | "problem", temp: "", digital: "", cleaning: "", notes: "" });
  const [ph, setPh] = useState({ temp: [] as File[], digital: [] as File[], cleaning: [] as File[] });
  const [tried, setTried] = useState(false);
  const errs = {
    condition: !f.condition, temp: !f.temp.trim(), digital: !f.digital.trim(), cleaning: !f.cleaning.trim(),
    notes: f.condition === "problem" && !f.notes.trim(), pTemp: ph.temp.length !== 1, pDigital: ph.digital.length !== 1, pClean: ph.cleaning.length !== 2,
  };
  const bad = Object.values(errs).some(Boolean);
  const e = (k: keyof typeof errs, key: TKey) => (tried && errs[k] ? t(key) : undefined);
  const save = async () => {
    setTried(true);
    if (bad || busy) return;
    try {
      const all = [...ph.temp, ...ph.digital, ...ph.cleaning];
      const r = await run(a, [ph.temp, ph.digital, ph.cleaning], ([pt, pd, pc]) => { once.before(printOf(f, all)); return audit.mutateAsync({
        client_id: once.id(), asset_id: a.id, condition: f.condition!, temp_reading: f.temp.trim(), digital_reading: f.digital.trim(),
        cleaning_notes: f.cleaning.trim(), notes: f.notes.trim() || null, temp_photos: pt, digital_photos: pd, cleaning_photos: pc,
      }); });
      if (once.kept(r.replayed, all)) { setFirst(true); return; }
      toast(t(f.condition === "problem" ? "mnt_problemSaved" : "saved"), "ok"); nav(`/asset/${a.id}`, { replace: true });
    } catch (x) { if (errorCode(x) !== "NETWORK") once.refused(); err(x); }
  };
  return (
    <div className="grid" style={{ maxWidth: 640 }} data-testid="audit-form">
      <section className="card glass" style={{ padding: 14 }}>
        <div className="q">{t("condition")}</div>
        <div className="chips" role="group" aria-label={t("condition")}>
          <button type="button" className="chip" aria-pressed={f.condition === "ok"} onClick={() => setF({ ...f, condition: "ok" })}>{t("condOk")}</button>
          <button type="button" className="chip c-bad" aria-pressed={f.condition === "problem"} onClick={() => setF({ ...f, condition: "problem" })}>{t("condProblem")}</button>
        </div>
        {e("condition", "condReq") && <div className="banner bad" style={{ margin: "8px 0 0" }}>{t("condReq")}</div>}
        {f.condition === "problem" && (
          <div style={{ marginTop: 10 }}>
            <Field label={t("problemNotes")} error={e("notes", "problemNotesReq")}>
              <textarea className="input" maxLength={2000} value={f.notes} onChange={(x) => setF({ ...f, notes: x.target.value })} data-testid="audit-notes" />
            </Field>
            <div className="banner warn" role="note" style={{ margin: "8px 0 0" }} data-testid="problem-note">{t(canReport ? "mnt_problemNoteCan" : "mnt_problemNote")}</div>
          </div>
        )}
      </section>
      <section className="card glass" style={{ padding: 14, display: "grid", gap: 10 }}>
        <Field label={t("fridgeTemp")} error={e("temp", "required")}>
          <input className="input num" maxLength={60} value={f.temp} onChange={(x) => setF({ ...f, temp: x.target.value })} data-testid="audit-temp" />
        </Field>
        <PhotoPicker files={ph.temp} onChange={(v) => setPh({ ...ph, temp: v })} max={1} label={t("fridgeTempPhoto")} testId="audit-temp-photo" />
        {e("pTemp", "photoReq") && <div className="banner bad" style={{ margin: 0 }}>{t("photoReq")}</div>}
      </section>
      <section className="card glass" style={{ padding: 14, display: "grid", gap: 10 }}>
        <Field label={t("digitalReading")} error={e("digital", "required")}>
          <input className="input num" maxLength={60} value={f.digital} onChange={(x) => setF({ ...f, digital: x.target.value })} data-testid="audit-digital" />
        </Field>
        <PhotoPicker files={ph.digital} onChange={(v) => setPh({ ...ph, digital: v })} max={1} label={t("digitalPhoto")} testId="audit-digital-photo" />
        {e("pDigital", "photoReq") && <div className="banner bad" style={{ margin: 0 }}>{t("photoReq")}</div>}
      </section>
      <section className="card glass" style={{ padding: 14, display: "grid", gap: 10 }}>
        <Field label={t("mnt_cleaning")} error={e("cleaning", "required")}>
          <textarea className="input" maxLength={2000} value={f.cleaning} onChange={(x) => setF({ ...f, cleaning: x.target.value })} data-testid="audit-cleaning" />
        </Field>
        <PhotoPicker files={ph.cleaning} onChange={(v) => setPh({ ...ph, cleaning: v })} min={2} max={2} label={t("cleaningPhotos")} testId="audit-cleaning-photo" />
        {e("pClean", "twoPhotosReq") && <div className="banner bad" style={{ margin: 0 }}>{t("twoPhotosReq")}</div>}
      </section>
      {first && <div className="banner warn" role="alert" style={{ margin: 0 }} data-testid="first-version-kept">{t("mnt_firstKept")}</div>}
      <button className="btn pri lg" disabled={!!busy} onClick={save} data-testid="audit-save"><Icon name="check" size={18} />{busy ?? t("saveAudit")}</button>
    </div>
  );
}

function AcForm({ a }: { a: Asset }) {
  const { t } = useI18n();
  const nav = useNavigate(); const toast = useToast(); const err = useErrorToast();
  const { periodic } = useServiceMutations();
  const { busy, run } = useUploadSubmit();
  const once = useSentOnce(); const [first, setFirst] = useState(false);
  const [files, setFiles] = useState<File[]>([]); const [notes, setNotes] = useState(""); const [tried, setTried] = useState(false);
  const save = async () => {
    setTried(true);
    if (!files.length || busy) return;
    try {
      const r = await run(a, [files], ([p]) => { once.before(printOf(notes.trim(), files)); return periodic.mutateAsync({ client_id: once.id(), asset_id: a.id, notes: notes.trim() || null, photos: p }); });
      if (once.kept(r.replayed, files)) { setFirst(true); return; }
      toast(t("saved"), "ok"); nav(`/asset/${a.id}`, { replace: true });
    } catch (x) { if (errorCode(x) !== "NETWORK") once.refused(); err(x); }
  };
  return (
    <div className="grid" style={{ maxWidth: 640 }} data-testid="ac-form">
      <section className="card glass" style={{ padding: 14, display: "grid", gap: 10 }}>
        <PhotoPicker files={files} onChange={setFiles} label={t("periodicPhoto")} testId="ac-photo" />
        {tried && !files.length && <div className="banner bad" style={{ margin: 0 }}>{t("photoReq")}</div>}
        <Field label={`${t("notes")} (${t("optional")})`}>
          <textarea className="input" maxLength={2000} value={notes} onChange={(x) => setNotes(x.target.value)} />
        </Field>
      </section>
      {first && <div className="banner warn" role="alert" style={{ margin: 0 }} data-testid="first-version-kept">{t("mnt_firstKept")}</div>}
      <button className="btn pri lg" disabled={!!busy} onClick={save} data-testid="ac-save"><Icon name="check" size={18} />{busy ?? t("save")}</button>
    </div>
  );
}
