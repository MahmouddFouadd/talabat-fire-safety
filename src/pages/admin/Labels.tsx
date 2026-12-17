import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Shell } from "../../components/Shell";
import { Empty, ErrorBox, Field, Loading, Modal, useErrorToast, useToast } from "../../components/ui";
import { Icon } from "../../components/icons";
import { Qr } from "../../components/Qr";
import { useStores } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useCan } from "../../lib/access";
import { useI18n, type TKey } from "../../lib/i18n";
import {
  BUILTIN_TEMPLATE, LABEL_LINES, PAGE_SIZES, qrUrl, specProblem, useLabelData, useLabelMutations, useLabelSettings, useLabelTemplates, validResolver,
  type LabelLine, type LabelSpec, type LabelTemplate, type LabelUnit,
} from "../../lib/labels";

const ROOM: Record<string, string> = { WC: "Walk in Chiller", WF: "Walk in Freezer", FRESH: "Fresh Room" };
const ORDER: Record<string, number> = { RE: 1, FR: 2, WC: 3, WF: 4, FRESH: 5, AC: 6 };
const sortUnits = (a: LabelUnit, b: LabelUnit) => (ORDER[a.type_code] ?? 50) - (ORDER[b.type_code] ?? 50) || a.type_code.localeCompare(b.type_code) || a.number - b.number;

/** Name on the steel plate, as on the branch plates: "FR1", "Walk in Chiller", "AC 1"; other types: the code and number. */
export function plateName(u: Pick<LabelUnit, "type_code" | "number">, sameType: number) {
  const room = ROOM[u.type_code];
  if (room) return { name: sameType > 1 || u.number > 1 ? `${room} ${u.number}` : room, big: false };
  if (u.type_code === "AC") return { name: `AC ${u.number}`, big: true };
  return { name: `${u.type_code}${u.number}`, big: true };
}
function lineText(l: LabelLine, u: LabelUnit, s: LabelSpec, sameType: number) {
  switch (l) {
    case "store_code": return u.store_code;
    case "store_name": return u.store_name;
    case "name": return u.name || plateName(u, sameType).name;
    case "type": return (s.lang === "ar" ? u.type_name_ar : u.type_name_en) || u.type_code;
    case "number": return String(u.number);
    case "label": return u.label;
  }
}

/** One label at its real size (mm). The preview and the print use this same component. */
export function LabelCard({ u, s, resolver, sameType }: { u: LabelUnit; s: LabelSpec; resolver: string; sameType: number }) {
  const qr = <Qr text={qrUrl(resolver, u.id)} size={`${s.qr}mm`} label={`QR ${u.store_code} - ${plateName(u, sameType).name}`} />;
  const box = { width: `${s.label_w}mm`, height: `${s.label_h}mm` };
  if (s.style === "plate") {
    const p = plateName(u, sameType);
    const [first, ...rest] = s.lines;
    const title = lineText(first, u, s, sameType);
    const sub = rest.map((l) => (l === "name" ? p.name : lineText(l, u, s, sameType))).join(" ");
    return (
      <div className={`plate${s.border ? "" : " plate-noborder"}`} style={box} data-testid={`plate-${u.label}`} dir={s.dir}>
        <div className="plate-in">
          <div className="plate-title" dir={s.dir}><b style={{ fontSize: `${s.title_pt}pt` }}>{title}</b>
            {sub && <span style={{ fontSize: `${p.big && rest[0] === "name" ? s.title_pt : s.sub_pt}pt` }}> - {sub}</span>}</div>
          <div className="plate-foot">
            {s.logo ? <img src="./brand/talabat-mart.png" alt="talabat mart" /> : <span />}
            {qr}
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className={`label-plain${s.border ? " bordered" : ""}`} style={box} data-testid={`plate-${u.label}`} dir={s.dir} lang={s.lang}>
      <div className="lp-text">
        {s.lines.map((l, i) => <div key={l} className={i === 0 ? "lp-title" : "lp-sub"} style={{ fontSize: `${i === 0 ? s.title_pt : s.sub_pt}pt` }}>{lineText(l, u, s, sameType)}</div>)}
        {s.logo && <img src="./brand/talabat-mart.png" alt="talabat mart" />}
      </div>
      {qr}
    </div>
  );
}

/** Pages at their real size: rows × columns per page; a label never splits across pages. */
export function LabelSheets({ units, s, resolver, preview }: { units: LabelUnit[]; s: LabelSpec; resolver: string; preview?: boolean }) {
  const per = s.cols * s.rows;
  const pages: LabelUnit[][] = [];
  for (let i = 0; i < units.length; i += per) pages.push(units.slice(i, i + per));
  const sameType = (u: LabelUnit) => units.filter((x) => x.type_code === u.type_code).length;
  return (
    <div className="label-sheets" data-testid={preview ? "label-preview" : "plates"}>
      {/* the printer's page = the template's page, no browser margin (the template has its own) */}
      {!preview && <style>{`@media print{@page{size:${s.page_w}mm ${s.page_h}mm;margin:0}}`}</style>}
      {pages.map((pg, i) => (
        <div key={i} className="label-page" data-testid="label-page" style={{
          width: `${s.page_w}mm`, height: `${s.page_h}mm`, padding: `${s.margin}mm`, gap: `${s.gap}mm`,
          gridTemplateColumns: `repeat(${s.cols}, ${s.label_w}mm)`, gridAutoRows: `${s.label_h}mm`,
        }}>
          {pg.map((u) => <LabelCard key={u.id} u={u} s={s} resolver={resolver} sameType={sameType(u)} />)}
        </div>
      ))}
    </div>
  );
}

const SAMPLE: LabelUnit = { id: "a0000000-0000-4000-8000-000000000000", store_code: "DS45", store_name: "Sample branch", category: "refrigeration", type_code: "FR", number: 1,
  label: "FR-1", name: null, type_name_ar: "تلاجة تجميد", type_name_en: "Reach-in freezer" };

/** Template designer: every size in mm, checked like the database does; the preview is the print component. */
function Designer({ tpl, onClose }: { tpl: LabelTemplate; onClose: () => void }) {
  const { t, lang } = useI18n(); const m = useLabelMutations(); const toast = useToast(); const toastErr = useErrorToast();
  const [s, setS] = useState<LabelSpec>({ ...tpl.spec, lines: [...tpl.spec.lines] });
  const [name, setName] = useState(tpl.id === "builtin" ? "" : tpl.name);
  const [isDefault, setDefault] = useState(tpl.id !== "builtin" && tpl.is_default);
  const [reason, setReason] = useState("");
  const problem = specProblem(s);
  const set = (k: keyof LabelSpec, v: number | string | boolean) => setS((x) => ({ ...x, [k]: v }));
  const num = (k: keyof LabelSpec, label: TKey, step = 1) => (
    <Field label={t(label)}>
      <input className="input num" type="number" inputMode="decimal" step={step} value={s[k] as number} data-testid={`lt-${k}`}
        onChange={(e) => set(k, e.target.value === "" ? Number.NaN : Number(e.target.value))} />
    </Field>
  );
  const setPage = (p: LabelSpec["page"]) => setS((x) => p === "custom" ? { ...x, page: p } : { ...x, page: p, page_w: PAGE_SIZES[p][0], page_h: PAGE_SIZES[p][1] });
  const toggleLine = (l: LabelLine) => setS((x) => ({ ...x, lines: x.lines.includes(l) ? x.lines.filter((y) => y !== l) : x.lines.length >= 4 ? x.lines : [...x.lines, l] }));
  const save = async () => {
    try {
      await m.save.mutateAsync({ id: tpl.id === "builtin" ? null : tpl.id, name: name.trim(), spec: s, is_default: isDefault, reason: reason.trim() });
      toast(t("saved"), "ok"); onClose();
    } catch (e) { toastErr(e); }
  };
  return (
    <Modal title={t("lb_designer")} onClose={onClose} footer={<>
      <button className="btn" onClick={onClose}>{t("cancel")}</button>
      <button className="btn pri" disabled={!!problem || !name.trim() || reason.trim().length < 3 || m.save.isPending} onClick={save} data-testid="lt-save">{t("save")}</button>
    </>}>
      <div style={{ display: "grid", gap: 10 }} data-testid="label-designer">
        <Field label={t("lb_tplName")}><input className="input" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} data-testid="lt-name" /></Field>
        <div className="g3">
          <Field label={t("lb_page")}>
            <select className="input" value={s.page} onChange={(e) => setPage(e.target.value as LabelSpec["page"])} data-testid="lt-page">
              <option value="A4">A4</option><option value="A5">A5</option><option value="custom">{t("lb_custom")}</option>
            </select>
          </Field>
          {num("page_w", "lb_pageW")}{num("page_h", "lb_pageH")}
          {num("label_w", "lb_labelW")}{num("label_h", "lb_labelH")}{num("qr", "lb_qr")}
          {num("cols", "lb_cols")}{num("rows", "lb_rows")}{num("gap", "lb_gap", 0.5)}
          {num("margin", "lb_margin", 0.5)}{num("title_pt", "lb_titlePt")}{num("sub_pt", "lb_subPt")}
          <Field label={t("lb_style")}>
            <select className="input" value={s.style} onChange={(e) => set("style", e.target.value)} data-testid="lt-style">
              <option value="plate">{t("lb_stylePlate")}</option><option value="plain">{t("lb_stylePlain")}</option>
            </select>
          </Field>
          <Field label={t("lb_dir")}>
            <select className="input" value={`${s.lang}-${s.dir}`} onChange={(e) => { const [l, d] = e.target.value.split("-"); setS((x) => ({ ...x, lang: l as LabelSpec["lang"], dir: d as LabelSpec["dir"] })); }} data-testid="lt-dir">
              <option value="en-ltr">English (LTR)</option><option value="ar-rtl">العربي (RTL)</option>
            </select>
          </Field>
        </div>
        <div className="chips" role="group" aria-label={t("lb_lines")}>
          {LABEL_LINES.map((l) => <button key={l} type="button" className="chip" aria-pressed={s.lines.includes(l)} onClick={() => toggleLine(l)} data-testid={`lt-line-${l}`}>{t(`lb_line_${l}` as TKey)}</button>)}
        </div>
        <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
          <label className="check" style={{ margin: 0 }}><input type="checkbox" checked={s.logo} onChange={(e) => set("logo", e.target.checked)} />{t("lb_logo")}</label>
          <label className="check" style={{ margin: 0 }}><input type="checkbox" checked={s.border} onChange={(e) => set("border", e.target.checked)} />{t("lb_border")}</label>
          <label className="check" style={{ margin: 0 }}><input type="checkbox" checked={isDefault} onChange={(e) => setDefault(e.target.checked)} data-testid="lt-default" />{t("lb_default")}</label>
        </div>
        {problem && <div className="banner warn" data-testid="lt-problem">{t(`lb_bad_${problem}` as TKey)}</div>}
        <p className="code" style={{ margin: 0 }}>{t("lb_perPage")}: <b className="num">{Number.isFinite(s.cols * s.rows) ? s.cols * s.rows : "—"}</b> · {lang === "ar" ? "المعاينة بالمقاس الحقيقي" : "Preview at real size"}</p>
        {!problem && <div className="sheet-scroll"><LabelCard u={SAMPLE} s={s} resolver="https://example.invalid" sameType={1} /></div>}
        <Field label={t("lb_reason")}><input className="input" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="lt-reason" /></Field>
      </div>
    </Modal>
  );
}

/** Address printed in every QR (admin only). Changing it affects labels printed afterwards; printed ones keep theirs. */
function ResolverCard() {
  const { t } = useI18n(); const st = useLabelSettings(); const m = useLabelMutations(); const toast = useToast(); const toastErr = useErrorToast();
  const [v, setV] = useState<string | null>(null);
  const cur = v ?? st.data?.resolver_url ?? "";
  if (!st.data?.saved) return null;
  return (
    <details className="card glass no-print" style={{ padding: 12 }} data-testid="resolver-card">
      <summary>{t("lb_resolver")}: <span className="code" dir="ltr">{st.data.resolver_url}</span></summary>
      <p className="code">{t("lb_resolverHint")}</p>
      <Field label={t("lb_resolver")} error={cur && !validResolver(cur) ? "https://host" : undefined}>
        <input className="input" dir="ltr" value={cur} onChange={(e) => setV(e.target.value.trim().toLowerCase())} data-testid="resolver-url" />
      </Field>
      <button className="btn pri" disabled={!validResolver(cur) || cur === st.data.resolver_url} data-testid="resolver-save"
        onClick={async () => { try { await m.resolver.mutateAsync(cur); setV(null); toast(t("saved"), "ok"); } catch (e) { toastErr(e); } }}>{t("save")}</button>
    </details>
  );
}

/** Equipment QR labels: choose a branch, the units and a template; the preview is exactly what prints. */
export default function Labels() {
  const { t, nf } = useI18n(); const { staff } = useAuth(); const can = useCan();
  const [params, setParams] = useSearchParams();
  const store = params.get("store") ?? "";
  const stores = useStores(); const data = useLabelData(store || null); const tpls = useLabelTemplates(); const m = useLabelMutations();
  const toastErr = useErrorToast();
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [tplId, setTplId] = useState<string | null>(null);
  const [design, setDesign] = useState<LabelTemplate | null>(null);
  const list = useMemo(() => [...(data.data?.units ?? [])].sort(sortUnits), [data.data]);
  const shown = list.filter((u) => !skip.has(u.id));
  const tplList = tpls.data?.list ?? [BUILTIN_TEMPLATE];
  const tpl = tplList.find((x) => x.id === tplId) ?? tplList.find((x) => x.is_default) ?? tplList[0];
  const canDesign = can("labels.templates") && !!tpls.data?.saved;
  const cur = stores.data?.find((s) => s.store_code === store);
  useEffect(() => { setSkip(new Set()); }, [store]);
  const per = tpl.spec.cols * tpl.spec.rows;

  return (
    <Shell title={t("labels")} actions={store && shown.length ? <button className="btn pri" onClick={() => window.print()} data-testid="print"><Icon name="report" size={16} />{t("print")} ({nf(shown.length)})</button> : undefined}>
      <div className="no-print" style={{ display: "grid", gap: 10, marginBottom: 12, maxWidth: 760 }}>
        <div className="g2">
          <Field label={t("chooseBranch")}>
            <select className="input" value={store} onChange={(e) => setParams(e.target.value ? { store: e.target.value } : {})} data-testid="label-branch">
              <option value="">{t("chooseBranch")}</option>
              {stores.data?.filter((s) => s.active).map((s) => <option key={s.store_code} value={s.store_code}>{s.name} · {s.store_code}</option>)}
            </select>
          </Field>
          <Field label={t("lb_template")}>
            <div style={{ display: "flex", gap: 6 }}>
              <select className="input" value={tpl.id} onChange={(e) => setTplId(e.target.value)} data-testid="label-template">
                {tplList.map((x) => <option key={x.id} value={x.id}>{x.name}{x.is_default ? ` (${t("defaultView")})` : ""}</option>)}
              </select>
              {canDesign && <button className="iconbtn" onClick={() => setDesign(tpl)} aria-label={t("lb_edit")} data-testid="tpl-edit"><Icon name="settings" size={16} /></button>}
              {canDesign && <button className="iconbtn" onClick={() => setDesign({ ...BUILTIN_TEMPLATE, id: "builtin", spec: { ...tpl.spec } })} aria-label={t("lb_new")} data-testid="tpl-new"><Icon name="plus" size={16} /></button>}
              {canDesign && tpl.id !== "builtin" && !tpl.is_default && <button className="iconbtn" aria-label={t("lb_archive")} data-testid="tpl-archive"
                onClick={async () => { const r = window.prompt(t("lb_reason")); if (r && r.trim().length >= 3) { try { await m.archive.mutateAsync({ id: tpl.id, reason: r.trim() }); setTplId(null); } catch (e) { toastErr(e); } } }}><Icon name="x" size={16} /></button>}
            </div>
          </Field>
        </div>
        <p className="code" style={{ margin: 0 }} data-testid="label-summary">
          {tpl.spec.page === "custom" ? `${tpl.spec.page_w}×${tpl.spec.page_h} mm` : tpl.spec.page} · {nf(tpl.spec.cols)}×{nf(tpl.spec.rows)} · {tpl.spec.label_w}×{tpl.spec.label_h} mm · QR {tpl.spec.qr} mm
          {shown.length > 0 && <> · <b className="num">{nf(shown.length)}</b> {t("lb_labels")} / <b className="num">{nf(Math.ceil(shown.length / per))}</b> {t("lb_pages")}</>}
        </p>
        {cur && <p className="code" style={{ margin: 0 }}>{t("labelsHint")} <Link to={`/admin/branch/${cur.store_code}`}>{cur.name}</Link></p>}
        {list.length > 0 && (
          <div className="chips" aria-label={t("labelsPick")}>
            {list.map((u) => (
              <button key={u.id} type="button" className="chip num" aria-pressed={!skip.has(u.id)}
                onClick={() => setSkip((s) => { const n = new Set(s); if (n.has(u.id)) n.delete(u.id); else n.add(u.id); return n; })}>{u.label}</button>
            ))}
          </div>
        )}
        {staff?.role === "admin" && <ResolverCard />}
      </div>
      {!store ? <Empty text={t("chooseBranch")} /> : data.isLoading ? <Loading /> : data.error ? <ErrorBox error={data.error} /> : !shown.length ? <Empty text={t("noEquipment")} /> : (
        <div className="sheet-scroll"><LabelSheets units={shown} s={tpl.spec} resolver={data.data!.resolver} /></div>
      )}
      {design && <Designer tpl={design} onClose={() => setDesign(null)} />}
    </Shell>
  );
}
