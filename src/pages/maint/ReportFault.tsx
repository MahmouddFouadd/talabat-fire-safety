import { useMemo, useRef, useState } from "react";
import { TypeName } from "../../components/TypeName";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Shell } from "../../components/Shell";
import { Empty, Field, Loaded, useErrorToast, useToast } from "../../components/ui";
import { Icon } from "../../components/icons";
import { PhotoPicker } from "../../components/Photos";
import { useSettings, useStores } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useAssets, useFaultMutations } from "../../lib/maint";
import { discardPhotos, newAddresses, newId, uploadPhotos } from "../../lib/photos";
import { errorCode } from "../../lib/errors";
import { useI18n } from "../../lib/i18n";
import { type AssetType } from "../../lib/types";
import { useDeptInfo } from "../../lib/filters";
import { useCatalog } from "../../lib/catalog";

/** Branch manager: type → number → comment → photo → send. Refrigeration and AC units alike (migration 22);
    the report goes to the zone's technicians of that section and the admins. */
export default function ReportFault() {
  const { t, nf } = useI18n();
  const { staff } = useAuth();
  const [params] = useSearchParams();
  const nav = useNavigate();
  const toast = useToast(); const errToast = useErrorToast();
  const store = staff?.role === "branch_manager" ? staff.branch_code : params.get("store");
  const stores = useStores(); const assets = useAssets(store);
  const settings = useSettings();
  const { report } = useFaultMutations();
  const [type, setType] = useState<AssetType | null>(null);
  const [assetId, setAssetId] = useState<string | null>(params.get("asset"));
  const [desc, setDesc] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const clientId = useRef(newId()); const sentAs = useRef("");

  const units = useMemo(() => (assets.data ?? []).filter((a) => a.active), [assets.data]);
  const cat = useCatalog(); const dinfo = useDeptInfo();
  const pre = units.find((a) => a.id === assetId);
  const curType = type ?? pre?.type_code ?? null;
  // every type that has units at this branch, in catalog order (any department the admin added)
  const order = (c: string) => { const i = (cat.data ?? []).findIndex((n) => n.code === c); return i < 0 ? 999 : i; };
  const types = [...new Set(units.map((a) => a.type_code))].sort((a, b) => order(a) - order(b));
  const numbers = units.filter((a) => a.type_code === curType);
  const unit = units.find((a) => a.id === assetId && a.type_code === curType);
  const branch = stores.data?.find((s) => s.store_code === store);

  const title = t("reportFault");
  // someone who reports for several branches (a role from Settings → Users & access) picks the branch first
  if (!store && staff?.role !== "branch_manager") return (
    <Shell title={title}>
      <Loaded of={[stores]}>{() => !(stores.data ?? []).length ? <Empty /> : (
        <div className="rowlist" data-testid="report-pick-store">
          <p className="muted" style={{ margin: 0 }}>{t("ac_pickBranch")}</p>
          {(stores.data ?? []).filter((s) => s.active).map((s) => (
            <Link key={s.store_code} className="rowitem" to={`/faults/new?store=${encodeURIComponent(s.store_code)}`}><b>{s.name}</b><span className="code num">{s.store_code}</span></Link>
          ))}
        </div>
      )}</Loaded>
    </Shell>
  );
  if (!store) return <Shell title={title}><div className="banner warn">{t("noBranch")}</div></Shell>;
  if (!assets.data || !stores.data) return <Shell title={title}><Loaded of={[assets, stores]}>{() => null}</Loaded></Shell>;

  const missing = !unit ? "chooseUnit" : !desc.trim() ? "faultDescReq" : files.length === 0 ? "photoReq" : null;
  async function send() {
    setTried(true);
    if (missing || !unit || busy) return;
    // the id is reused only to resend the same report; another unit or text is another report
    const what = `${unit.id}|${desc.trim()}`;
    if (sentAs.current && sentAs.current !== what) { clientId.current = newId(); newAddresses(files); }
    sentAs.current = what;
    let paths: string[] = [];
    try {
      setBusy(t("uploading"));
      paths = await uploadPhotos(unit.store_code, unit.id, files, (d, n) => setBusy(`${t("uploading")} ${nf(d)}/${nf(n)}`));
      setBusy(t("sending"));
      const r = await report.mutateAsync({ client_id: clientId.current, asset_id: unit.id, description: desc.trim(), photos: paths });
      toast(`${t("faultSent")} · ${r.code}`, "ok");
      nav(`/faults/${r.id}`, { replace: true });
    } catch (e) {
      // no answer: the server may have saved it — keep the id and the photos so a retry is recognised, not duplicated
      if (errorCode(e) !== "NETWORK") { await discardPhotos(paths); clientId.current = newId(); }
      errToast(e);
    } finally { setBusy(null); }
  }

  return (
    <Shell title={title}>
      <p className="muted" style={{ marginTop: 0 }}>{branch?.name ?? store} <span className="code num">{store}</span></p>
      {units.length === 0 ? <Empty text={t("noEquipment")} /> : (
        <div className="grid" style={{ maxWidth: 640 }}>
          <section className="card glass" style={{ padding: 14 }}>
            <div className="q">1. {t("chooseFridgeType")}</div>
            <div className="chips" role="group" aria-label={t("chooseFridgeType")} data-testid="fault-type">
              {types.map((ty) => (
                <button key={ty} type="button" className="chip" aria-pressed={curType === ty} onClick={() => { setType(ty); setAssetId(null); }}>
                  <Icon name={dinfo.icon(cat.data?.find((x) => x.code === ty)?.department)} size={16} /> <TypeName code={ty} /> <span className="code">{ty === "FRESH" ? "Fresh" : ty}</span>
                </button>
              ))}
            </div>
          </section>
          {curType && (
            <section className="card glass" style={{ padding: 14 }}>
              <div className="q">2. {t("chooseFridgeNumber")}</div>
              <div className="chips" role="group" aria-label={t("chooseFridgeNumber")} data-testid="fault-number">
                {numbers.map((a) => (
                  <button key={a.id} type="button" className="chip num" style={{ minWidth: 64 }} aria-pressed={assetId === a.id} onClick={() => setAssetId(a.id)}>{a.label}</button>
                ))}
              </div>
            </section>
          )}
          {unit && (
            <section className="card glass" style={{ padding: 14, display: "grid", gap: 10 }}>
              <div className="q">3. {t("faultDetails")} — <b className="num">{unit.label}</b></div>
              <Field label={t("faultDesc")} error={tried && !desc.trim() ? t("faultDescReq") : undefined}>
                <textarea className="input" maxLength={2000} value={desc} onChange={(e) => setDesc(e.target.value)} placeholder={t("faultDescPh")} data-testid="fault-desc" />
              </Field>
              <PhotoPicker files={files} onChange={setFiles} label={t("faultPhoto")} testId="fault-photos" />
              {tried && files.length === 0 && <div className="banner bad" style={{ margin: 0 }}>{t("photoReq")}</div>}
            </section>
          )}
          {tried && missing === "chooseUnit" && <div className="banner bad">{t("chooseUnit")}</div>}
          <button className="btn pri lg" disabled={!!busy} onClick={send} data-testid="fault-send">
            <Icon name="bell" size={18} />{busy ?? t("sendFault")}
          </button>
          <p className="code" style={{ margin: 0 }}>{t(settings.data?.notify_managers_on_fault === false ? "faultGoesTo" : "mnt_goesTo")}</p>
        </div>
      )}
    </Shell>
  );
}
