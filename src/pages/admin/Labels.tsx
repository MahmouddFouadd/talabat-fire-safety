import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type PointerEvent as RPointerEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Shell } from "../../components/Shell";
import { Empty, ErrorBox, Field, Loaded, Loading, Modal, useConfirm, useErrorToast, useToast } from "../../components/ui";
import { Icon } from "../../components/icons";
import { Qr } from "../../components/Qr";
import { useStores } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useCan } from "../../lib/access";
import { useDepartments } from "../../lib/filters";
import { useCatalog } from "../../lib/catalog";
import { useI18n, type TKey } from "../../lib/i18n";
import {
  ALL_ELEMENTS, BUILTIN_TEMPLATE, FIT_MIN_PT, PAGE_SIZES, TEXT_ELEMENTS, elementText, pageSize, perPage, plateName, presetSpec, qrModuleMm, qrUrl,
  defaultTemplateOf, specProblems, specWarnings, useLabelData, useLabelDefaults, useLabelMutations, useLabelSettings, useLabelTemplates, validResolver,
  type ElementId, type LabelElement, type LabelSpec, type LabelTemplate, type LabelUnit, type PagePreset, type Problem,
} from "../../lib/labels";

const PX_PER_MM = 96 / 25.4;
const ORDER: Record<string, number> = { RE: 1, FR: 2, WC: 3, WF: 4, FRESH: 5, AC: 6 };
const sortUnits = (a: LabelUnit, b: LabelUnit) => (ORDER[a.type_code] ?? 50) - (ORDER[b.type_code] ?? 50) || a.type_code.localeCompare(b.type_code) || a.number - b.number;
const mm = (v: number) => `${v}mm`;
const r1 = (v: number) => Math.round(v * 10) / 10;
const BROKEN = ["number", "size_positive", "padding", "grid"];

/** Text that shrinks to fit its box (never overflows or gets clipped); flags itself when even FIT_MIN_PT does not fit. */
function FitText({ text, e }: { text: string; e: LabelElement }) {
  const box = useRef<HTMLDivElement>(null); const span = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const b = box.current, t = span.current; if (!b || !t) return;
    let pt = e.size_pt ?? 10; t.style.fontSize = `${pt}pt`;
    const over = () => t.scrollWidth > b.clientWidth + 0.5 || t.scrollHeight > b.clientHeight + 0.5;
    while (over() && pt > FIT_MIN_PT) { pt = Math.max(FIT_MIN_PT, pt - 0.5); t.style.fontSize = `${pt}pt`; }
    b.dataset.fitPt = String(pt);
    if (over()) b.dataset.overflow = "1"; else delete b.dataset.overflow;
  }, [text, e.size_pt, e.w, e.h, e.bold]);
  const jh = e.align_h === "center" ? "center" : e.align_h === "end" ? "flex-end" : "flex-start";
  const jv = e.align_v === "middle" ? "center" : e.align_v === "bottom" ? "flex-end" : "flex-start";
  return (
    <div ref={box} className="lbl-text" data-el={e.id} style={{ display: "flex", justifyContent: jh, alignItems: jv, textAlign: e.align_h === "center" ? "center" : e.align_h === "end" ? "end" : "start", width: "100%", height: "100%", overflow: "hidden" }}>
      <span ref={span} style={{ fontWeight: e.bold ? 800 : 600, lineHeight: 1.08, overflowWrap: "anywhere", maxWidth: "100%" }}>{text}</span>
    </div>
  );
}

/** One label at its real size. The editor preview, the page preview and the print all use this component. */
export function LabelCard({ u, s, resolver, sameType, edit }: { u: LabelUnit; s: LabelSpec; resolver: string; sameType: number;
  edit?: { selected: ElementId | null; onSelect: (id: ElementId) => void; onChange: (id: ElementId, p: Partial<LabelElement>) => void; zoom: number } }) {
  const l = s.label; const cw = l.w - 2 * l.padding, ch = l.h - 2 * l.padding;
  const rtl = s.dir === "rtl";
  const drag = (ev: RPointerEvent, e: LabelElement, mode: "move" | "resize") => {
    if (!edit) return;
    ev.preventDefault(); ev.stopPropagation(); edit.onSelect(e.id);
    const sx = ev.clientX, sy = ev.clientY, k = PX_PER_MM * edit.zoom;
    const onMove = (mv: PointerEvent) => {
      const dx = ((mv.clientX - sx) / k) * (rtl ? -1 : 1), dy = (mv.clientY - sy) / k;   // x runs from the start edge (right in RTL)
      if (mode === "move") edit.onChange(e.id, { x: r1(Math.min(Math.max(0, e.x + dx), cw - e.w)), y: r1(Math.min(Math.max(0, e.y + dy), ch - e.h)) });
      else {
        let w = r1(Math.max(1, Math.min(e.w + dx, cw - e.x))), h = r1(Math.max(1, Math.min(e.h + dy, ch - e.y)));
        if (e.id === "qr") { w = h = r1(Math.min(w, h)); }
        edit.onChange(e.id, { w, h });
      }
    };
    const onUp = () => { window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", onUp); };
    window.addEventListener("pointermove", onMove); window.addEventListener("pointerup", onUp);
  };
  return (
    <div className={`lbl lbl-${l.style}`} data-testid={`plate-${u.label}`} dir={s.dir} lang={s.lang}
      style={{ width: mm(l.w), height: mm(l.h), padding: mm(l.padding), borderWidth: mm(l.border_mm), borderRadius: mm(l.radius_mm) }}>
      <div className="lbl-in" style={{ position: "relative", width: mm(cw), height: mm(ch) }}>
        {s.elements.filter((e) => e.show).map((e) => {
          const style: CSSProperties = { position: "absolute", top: mm(e.y), width: mm(e.w), height: mm(e.h), [rtl ? "right" : "left"]: mm(e.x) };
          const sel = edit && edit.selected === e.id;
          return (
            <div key={e.id} className={`lbl-el${edit ? " editable" : ""}${sel ? " sel" : ""}`} style={style} data-el-box={e.id}
              onPointerDown={edit ? (ev) => drag(ev, e, "move") : undefined}>
              {e.id === "qr" ? <Qr text={qrUrl(resolver, u.id)} size={mm(e.w)} label={`QR ${u.store_code} - ${plateName(u, sameType)}`} />
                : e.id === "logo" ? <img src="./brand/talabat-mart.png" alt="talabat mart" style={{ width: "100%", height: "100%", objectFit: "contain", objectPosition: rtl ? "right bottom" : "left bottom" }} />
                : <FitText text={elementText(e.id, u, s.lang, sameType)} e={e} />}
              {sel && <span className="lbl-handle" onPointerDown={(ev) => drag(ev, e, "resize")} data-testid="lt-resize" aria-hidden />}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Pages of one template at their real size: rows × columns per page; a label never splits across pages.
    `all` = every unit of the branch: the printed name must not depend on which of them are being printed. */
/** The preview made as small as the screen needs, so a phone shows whole sheets. Only drawn smaller (a transform): the layout and the print keep the real size. */
function FitWidth({ children }: { children: ReactNode }) {
  const out = useRef<HTMLDivElement>(null); const inn = useRef<HTMLDivElement>(null); const [fit, setFit] = useState({ k: 1, h: 0 });
  useLayoutEffect(() => {
    const o = out.current!, i = inn.current!;
    const run = () => { const k = Math.min(1, o.clientWidth / i.offsetWidth); setFit((p) => (Math.abs(p.k - k) < 0.002 && p.h === i.offsetHeight ? p : { k, h: i.offsetHeight })); };
    const ro = new ResizeObserver(run); ro.observe(o); ro.observe(i); run();
    return () => ro.disconnect();
  }, []);
  const small = fit.k < 1;
  return <div ref={out} className="sheet-scroll fit-out" style={small ? { height: fit.h * fit.k } : undefined} data-testid="label-preview">
    <div ref={inn} className="fit-in" style={small ? { transform: `scale(${fit.k})` } : undefined}>{children}</div></div>;
}

function Sheets({ units, all = units, s, resolver, pageName, testId }: { units: LabelUnit[]; all?: LabelUnit[]; s: LabelSpec; resolver: string; pageName: string; testId: string }) {
  const per = perPage(s);
  const pages: LabelUnit[][] = [];
  for (let i = 0; i < units.length; i += per) pages.push(units.slice(i, i + per));
  const sameType = (u: LabelUnit) => all.filter((x) => x.type_code === u.type_code).length;
  const m = s.page.margin, pm = s.page.printer_margin;
  return (
    <div className="label-sheets" data-testid={testId}>
      {pages.map((pg, i) => (
        <div key={i} className="label-page" data-testid="label-page" dir={s.dir}
          style={{ page: pageName, width: mm(s.page.w), height: mm(s.page.h),
            paddingTop: mm(Math.max(m.t, pm)), paddingRight: mm(Math.max(m.r, pm)), paddingBottom: mm(Math.max(m.b, pm)), paddingLeft: mm(Math.max(m.l, pm)),
            columnGap: mm(s.label.gap_x), rowGap: mm(s.label.gap_y), gridTemplateColumns: `repeat(${s.label.cols}, ${mm(s.label.w)})`, gridAutoRows: mm(s.label.h) } as CSSProperties}>
          {pg.map((u) => <LabelCard key={u.id} u={u} s={s} resolver={resolver} sameType={sameType(u)} />)}
        </div>
      ))}
    </div>
  );
}

const SAMPLES: Record<"short" | "long_ar" | "long_en", LabelUnit> = {
  short: { id: "a0000000-0000-4000-8000-000000000000", store_code: "DS45", store_name: "Lebanon Square", category: "refrigeration", type_code: "FR", number: 1,
    label: "FR-1", name: null, type_name_ar: "تلاجة تجميد", type_name_en: "Reach-in freezer", dept_name_ar: "التبريد", dept_name_en: "Refrigeration" },
  long_ar: { id: "a0000000-0000-4000-8000-000000000001", store_code: "DS145", store_name: "فرع مدينة نصر الحي العاشر بجوار المول الكبير", category: "electrical", type_code: "MDB",
    number: 12, label: "MDB-12", name: "لوحة التوزيع الرئيسية للطابق الأرضي والمخازن الخلفية", type_name_ar: "لوحة توزيع رئيسية منخفضة الجهد", type_name_en: "Main low-voltage distribution board",
    dept_name_ar: "الكهرباء والطاقة", dept_name_en: "Electrical & power" },
  long_en: { id: "a0000000-0000-4000-8000-000000000002", store_code: "DS145", store_name: "Nasr City 10th District next to the big mall", category: "electrical", type_code: "MDB",
    number: 12, label: "MDB-12", name: "Main distribution board ground floor and back stores", type_name_ar: "لوحة توزيع رئيسية", type_name_en: "Main low-voltage distribution board",
    dept_name_ar: "الكهرباء", dept_name_en: "Electrical & power" },
};

function ProblemList({ list, kind }: { list: Problem[]; kind: "bad" | "warn" }) {
  const { t } = useI18n();
  if (!list.length) return null;
  return (
    <div className={`banner ${kind === "bad" ? "bad" : "warn"}`} data-testid={kind === "bad" ? "lt-problem" : "lt-warning"}>
      <ul style={{ margin: 0, paddingInlineStart: 18 }}>
        {list.map((p, i) => <li key={i}>{t(`lb_p_${p.code}` as TKey)}{p.el ? ` — ${t(`lb_el_${p.el}` as TKey)}` : ""}{p.value !== undefined ? ` (${p.value})` : ""}</li>)}
      </ul>
    </div>
  );
}

/** Template designer: every size in mm, checked like the database does; live real-size preview with drag and resize. */
function Designer({ tpl, copy, onClose, resolver }: { tpl: LabelTemplate; copy?: boolean; onClose: () => void; resolver: string }) {
  const { t } = useI18n(); const m = useLabelMutations(); const toast = useToast(); const toastErr = useErrorToast();
  const [s, setS] = useState<LabelSpec>(() => structuredClone(tpl.spec));
  const [name, setName] = useState(copy ? `${tpl.name} (${t("lb_copy")})` : tpl.id === "builtin" ? "" : tpl.name);
  const [isDefault, setDefault] = useState(!copy && tpl.id !== "builtin" && tpl.is_default);
  const keepDefault = !copy && tpl.id !== "builtin" && tpl.is_default;   // the database refuses to be left without a default
  const [reason, setReason] = useState("");
  const [sel, setSel] = useState<ElementId | null>("qr");
  const [sample, setSample] = useState<keyof typeof SAMPLES>("short");
  // a phone opens the drawing at a size that fits the dialog
  const [zoom, setZoom] = useState(() => (window.innerWidth > 900 ? 1 : Math.max(0.25, Math.min(1, Math.floor(((window.innerWidth - 60) / (tpl.spec.label.w * PX_PER_MM)) * 4) / 4))));
  const [view, setView] = useState<"label" | "page">("label");
  const [overflow, setOverflow] = useState<string[]>([]);
  const checkRef = useRef<HTMLDivElement>(null);
  const problems = useMemo(() => specProblems(s, resolver), [s, resolver]);
  const warnings = useMemo(() => specWarnings(s, resolver), [s, resolver]);
  const broken = problems.some((p) => BROKEN.includes(p.code));
  // text that does not fit even at the smallest size, in any sample (short, long Arabic, long English)
  useEffect(() => {
    const id = window.setTimeout(() => {
      const els = Array.from(checkRef.current?.querySelectorAll<HTMLElement>("[data-overflow='1']") ?? []);
      setOverflow([...new Set(els.map((x) => x.dataset.el ?? ""))]);
    }, 80);
    return () => window.clearTimeout(id);
  }, [s]);
  const setPage = (p: Partial<LabelSpec["page"]>) => setS((x) => {
    const page = { ...x.page, ...p };
    if (page.preset !== "custom" && (p.preset !== undefined || p.orientation !== undefined)) [page.w, page.h] = pageSize(page.preset, page.orientation, page.w, page.h);
    return { ...x, page };
  });
  const setLabel = (p: Partial<LabelSpec["label"]>) => setS((x) => ({ ...x, label: { ...x.label, ...p } }));
  const setEl = (id: ElementId, p: Partial<LabelElement>) => setS((x) => ({ ...x, elements: x.elements.map((e) => {
    if (e.id !== id) return e;
    const n = { ...e, ...p };
    if (id === "qr") { if (p.w !== undefined && p.h === undefined) n.h = n.w; if (p.h !== undefined && p.w === undefined) n.w = n.h; }   // a QR stays square
    return n;
  }) }));
  const num = (label: TKey, value: number, onChange: (v: number) => void, testId: string, step = 0.5) => (
    <Field label={t(label)}>
      <input className="input num" type="number" inputMode="decimal" step={step} value={Number.isFinite(value) ? value : ""} data-testid={testId}
        onChange={(e) => onChange(e.target.value === "" ? Number.NaN : Number(e.target.value))} />
    </Field>
  );
  const e = s.elements.find((x) => x.id === sel) ?? null;
  const blocked = problems.length > 0 || overflow.length > 0;
  const save = async () => {
    try {
      await m.save.mutateAsync({ id: tpl.id === "builtin" || copy ? null : tpl.id, name: name.trim(), spec: s, is_default: isDefault, reason: reason.trim() });
      toast(t("saved"), "ok"); onClose();
    } catch (err) { toastErr(err); }
  };
  const cw = s.label.w - 2 * s.label.padding, ch = s.label.h - 2 * s.label.padding;
  return (
    <Modal title={t("lb_designer")} onClose={onClose} wide footer={<>
      <button className="btn" onClick={onClose}>{t("cancel")}</button>
      <button className="btn pri" disabled={blocked || !name.trim() || reason.trim().length < 3 || m.save.isPending} onClick={save} data-testid="lt-save">{t("save")}</button>
    </>}>
      <div className="designer" data-testid="label-designer">
        <div className="designer-form">
          <Field label={t("lb_tplName")}><input className="input" maxLength={80} value={name} onChange={(x) => setName(x.target.value)} data-testid="lt-name" /></Field>
          <div className="q" style={{ margin: 0 }}>{t("lb_presets")}</div>
          <div className="chips">
            {(["plate", "a4_3x7", "a5_2x4", "thermal_50x30", "thermal_100x70", "thermal_100x150"] as const).map((k) => (
              <button key={k} type="button" className="chip" onClick={() => setS(presetSpec(k, s))} data-testid={`lt-preset-${k}`}>{t(`lb_preset_${k}` as TKey)}</button>
            ))}
          </div>
          <details open className="designer-sec"><summary>{t("lb_secPage")}</summary>
            <div className="g3">
              <Field label={t("lb_page")}>
                <select className="input" value={s.page.preset} onChange={(x) => setPage({ preset: x.target.value as PagePreset })} data-testid="lt-page">
                  {(Object.keys(PAGE_SIZES) as PagePreset[]).map((p) => <option key={p} value={p}>{p}</option>)}<option value="custom">{t("lb_custom")}</option>
                </select>
              </Field>
              <Field label={t("lb_orientation")}>
                <select className="input" value={s.page.orientation} onChange={(x) => setPage({ orientation: x.target.value as "portrait" | "landscape" })} data-testid="lt-orientation">
                  <option value="portrait">{t("lb_portrait")}</option><option value="landscape">{t("lb_landscape")}</option>
                </select>
              </Field>
              {s.page.preset === "custom" ? <>{num("lb_pageW", s.page.w, (v) => setPage({ w: v }), "lt-page_w")}{num("lb_pageH", s.page.h, (v) => setPage({ h: v }), "lt-page_h")}</>
                : <p className="code num" style={{ margin: "26px 0 0" }} data-testid="lt-page-size">{s.page.w} × {s.page.h} mm</p>}
              {num("lb_marginT", s.page.margin.t, (v) => setPage({ margin: { ...s.page.margin, t: v } }), "lt-margin_t")}
              {num("lb_marginR", s.page.margin.r, (v) => setPage({ margin: { ...s.page.margin, r: v } }), "lt-margin_r")}
              {num("lb_marginB", s.page.margin.b, (v) => setPage({ margin: { ...s.page.margin, b: v } }), "lt-margin_b")}
              {num("lb_marginL", s.page.margin.l, (v) => setPage({ margin: { ...s.page.margin, l: v } }), "lt-margin_l")}
              {num("lb_printerMargin", s.page.printer_margin, (v) => setPage({ printer_margin: v }), "lt-printer_margin")}
            </div>
          </details>
          <details open className="designer-sec"><summary>{t("lb_secLabel")}</summary>
            <div className="g3">
              {num("lb_labelW", s.label.w, (v) => setLabel({ w: v }), "lt-label_w")}{num("lb_labelH", s.label.h, (v) => setLabel({ h: v }), "lt-label_h")}
              {num("lb_padding", s.label.padding, (v) => setLabel({ padding: v }), "lt-padding")}
              {num("lb_cols", s.label.cols, (v) => setLabel({ cols: v }), "lt-cols", 1)}{num("lb_rows", s.label.rows, (v) => setLabel({ rows: v }), "lt-rows", 1)}
              {num("lb_gapX", s.label.gap_x, (v) => setLabel({ gap_x: v }), "lt-gap_x")}{num("lb_gapY", s.label.gap_y, (v) => setLabel({ gap_y: v }), "lt-gap_y")}
              {num("lb_border", s.label.border_mm, (v) => setLabel({ border_mm: v }), "lt-border", 0.1)}{num("lb_radius", s.label.radius_mm, (v) => setLabel({ radius_mm: v }), "lt-radius")}
              <Field label={t("lb_style")}>
                <select className="input" value={s.label.style} onChange={(x) => setLabel({ style: x.target.value as "plate" | "plain" })} data-testid="lt-style">
                  <option value="plate">{t("lb_stylePlate")}</option><option value="plain">{t("lb_stylePlain")}</option>
                </select>
              </Field>
              <Field label={t("lb_dir")}>
                <select className="input" value={`${s.lang}-${s.dir}`} onChange={(x) => { const [lg, d] = x.target.value.split("-"); setS((y) => ({ ...y, lang: lg as "en" | "ar", dir: d as "ltr" | "rtl" })); }} data-testid="lt-dir">
                  <option value="en-ltr">English (LTR)</option><option value="ar-rtl">العربي (RTL)</option>
                </select>
              </Field>
            </div>
          </details>
          <details open className="designer-sec"><summary>{t("lb_secElements")}</summary>
            <div className="chips" role="group" aria-label={t("lb_secElements")}>
              {ALL_ELEMENTS.map((id) => {
                const x = s.elements.find((y) => y.id === id);
                if (!x) return null;
                return (
                  <span key={id} className={`chip${sel === id ? " c-ok" : ""}`} style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                    <input type="checkbox" checked={x.show} onChange={(v) => setEl(id, { show: v.target.checked })} aria-label={`${t("lb_show")}: ${t(`lb_el_${id}` as TKey)}`} data-testid={`lt-show-${id}`} />
                    <button type="button" className="linklike" onClick={() => setSel(id)} data-testid={`lt-sel-${id}`}>{t(`lb_el_${id}` as TKey)}</button>
                  </span>
                );
              })}
            </div>
            {e && (
              <div className="g3" data-testid="lt-element">
                {num("lb_x", e.x, (v) => setEl(e.id, { x: v }), "lt-el-x")}{num("lb_y", e.y, (v) => setEl(e.id, { y: v }), "lt-el-y")}
                {num(e.id === "qr" ? "lb_qrSize" : "lb_w", e.w, (v) => setEl(e.id, { w: v }), "lt-el-w")}
                {num(e.id === "qr" ? "lb_qrSizeH" : "lb_h", e.h, (v) => setEl(e.id, { h: v }), "lt-el-h")}
                {TEXT_ELEMENTS.includes(e.id) && <>
                  {num("lb_fontPt", e.size_pt ?? 10, (v) => setEl(e.id, { size_pt: v }), "lt-el-size")}
                  <Field label={t("lb_alignH")}>
                    <select className="input" value={e.align_h ?? "start"} onChange={(x) => setEl(e.id, { align_h: x.target.value as LabelElement["align_h"] })} data-testid="lt-el-align_h">
                      <option value="start">{t("lb_start")}</option><option value="center">{t("lb_center")}</option><option value="end">{t("lb_end")}</option>
                    </select>
                  </Field>
                  <Field label={t("lb_alignV")}>
                    <select className="input" value={e.align_v ?? "top"} onChange={(x) => setEl(e.id, { align_v: x.target.value as LabelElement["align_v"] })} data-testid="lt-el-align_v">
                      <option value="top">{t("lb_top")}</option><option value="middle">{t("lb_middle")}</option><option value="bottom">{t("lb_bottom")}</option>
                    </select>
                  </Field>
                  <label className="check" style={{ margin: "26px 0 0" }}><input type="checkbox" checked={!!e.bold} onChange={(x) => setEl(e.id, { bold: x.target.checked })} />{t("lb_bold")}</label>
                </>}
                {e.id === "qr" && <p className="code num" style={{ margin: "26px 0 0" }} data-testid="lt-qr-module">{t("lb_qrModule")}: {Math.round(qrModuleMm(e.w, resolver) * 100) / 100} mm</p>}
              </div>
            )}
          </details>
        </div>
        <div className="designer-preview">
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <b className="num" data-testid="lt-dims">{s.label.w} × {s.label.h} mm</b>
            {e && e.show && <span className="code num" data-testid="lt-el-dims">{t(`lb_el_${e.id}` as TKey)}: {e.w} × {e.h} mm @ {e.x}, {e.y}</span>}
            <select className="input" style={{ width: "auto", minHeight: 34 }} value={sample} onChange={(x) => setSample(x.target.value as keyof typeof SAMPLES)} aria-label={t("lb_sample")} data-testid="lt-sample">
              <option value="short">{t("lb_sampleShort")}</option><option value="long_ar">{t("lb_sampleLongAr")}</option><option value="long_en">{t("lb_sampleLongEn")}</option>
            </select>
            <div className="seg" role="group" aria-label={t("lb_view")}>
              <button type="button" aria-pressed={view === "label"} onClick={() => setView("label")} data-testid="lt-view-label">{t("lb_viewLabel")}</button>
              <button type="button" aria-pressed={view === "page"} onClick={() => { setView("page"); setZoom((z) => Math.min(z, 0.5)); }} data-testid="lt-view-page">{t("lb_viewPage")}</button>
            </div>
            <label className="code" style={{ display: "inline-flex", gap: 4, alignItems: "center" }}>{t("lb_zoom")}
              <input type="range" min={0.25} max={4} step={0.25} value={zoom} onChange={(x) => setZoom(Number(x.target.value))} aria-label={t("lb_zoom")} data-testid="lt-zoom" />{zoom}×</label>
          </div>
          <p className="code" style={{ margin: "4px 0" }}>{t("lb_dragHint")}</p>
          <div className="sheet-scroll designer-canvas" data-testid="lt-canvas">
            {!broken && view === "label" && (
              <div style={{ transform: `scale(${zoom})`, transformOrigin: "top left", width: `calc(${mm(s.label.w)} * ${zoom})`, height: `calc(${mm(s.label.h)} * ${zoom})` }}>
                <LabelCard u={SAMPLES[sample]} s={s} resolver={resolver} sameType={1} edit={{ selected: sel, onSelect: setSel, onChange: setEl, zoom }} />
              </div>
            )}
            {/* the whole first sheet, as it prints: page, margins, printer edge, grid and gaps */}
            {!broken && view === "page" && (
              <div style={{ transform: `scale(${zoom})`, transformOrigin: "top left", width: `calc(${mm(s.page.w)} * ${zoom})`, height: `calc(${mm(s.page.h)} * ${zoom})` }}>
                <Sheets units={Array.from({ length: Math.min(perPage(s), 500) }, (_, i) => ({ ...SAMPLES[sample], id: SAMPLES[sample].id.slice(0, -4) + String(i).padStart(4, "0"), number: i + 1 }))}
                  s={s} resolver={resolver} pageName="auto" testId="lt-page-preview" />
              </div>
            )}
          </div>
          {/* the same label with every sample, laid out invisibly, to find text that cannot fit */}
          <div ref={checkRef} aria-hidden style={{ position: "fixed", visibility: "hidden", pointerEvents: "none", left: -20000, top: 0 }}>
            {!broken && (Object.keys(SAMPLES) as (keyof typeof SAMPLES)[]).map((k) => <LabelCard key={k} u={SAMPLES[k]} s={s} resolver={resolver} sameType={1} />)}
          </div>
          <p className="code num" style={{ margin: "6px 0" }} data-testid="lt-summary">{t("lb_content")}: {r1(cw)} × {r1(ch)} mm · {t("lb_perPage")}: <b>{perPage(s)}</b> · {t("lb_page")}: {s.page.w} × {s.page.h} mm</p>
          <ProblemList list={[...problems, ...overflow.map((x) => ({ code: "overflow", el: x as ElementId }))]} kind="bad" />
          <ProblemList list={warnings} kind="warn" />
        </div>
      </div>
      <div className="g2" style={{ marginTop: 10 }}>
        <label className="check" style={{ margin: 0 }}><input type="checkbox" checked={isDefault} disabled={keepDefault} onChange={(x) => setDefault(x.target.checked)} data-testid="lt-default" />{t("lb_default")}
          {keepDefault && <span className="code">{t("ac_lbKeepDefault")}</span>}</label>
        <Field label={t("lb_reason")}><input className="input" maxLength={300} value={reason} onChange={(x) => setReason(x.target.value)} data-testid="lt-reason" /></Field>
      </div>
    </Modal>
  );
}

/** Address printed in every QR (admin only). Changing it affects labels printed afterwards; printed ones keep theirs. */
function ResolverCard({ sampleId }: { sampleId: string }) {
  const { t } = useI18n(); const st = useLabelSettings(); const m = useLabelMutations(); const toast = useToast(); const toastErr = useErrorToast();
  const [v, setV] = useState<string | null>(null); const [asking, setAsking] = useState(false);
  const cur = v ?? st.data?.resolver_url ?? "";
  if (st.error && !st.data) return <ErrorBox error={st.error} onRetry={() => st.refetch()} />;
  if (!st.data?.saved) return null;
  const save = async () => { try { await m.resolver.mutateAsync(cur); setAsking(false); setV(null); toast(t("saved"), "ok"); } catch (e) { toastErr(e); } };
  return (
    <details className="card glass no-print" style={{ padding: 12 }} data-testid="resolver-card">
      <summary>{t("lb_resolver")}: <span className="code" dir="ltr">{st.data.resolver_url}</span></summary>
      <p className="code">{t("lb_resolverHint")}</p>
      <Field label={t("lb_resolver")} error={cur && !validResolver(cur) ? "https://host" : undefined}>
        <input className="input" dir="ltr" value={cur} onChange={(e) => setV(e.target.value.trim().toLowerCase())} data-testid="resolver-url" />
      </Field>
      <button className="btn pri" disabled={!validResolver(cur) || cur === st.data.resolver_url} data-testid="resolver-save"
        onClick={() => setAsking(true)}>{t("save")}</button>
      {asking && (
        <Modal title={t("lb_resolverAsk")} onClose={() => setAsking(false)}
          footer={<><button className="btn" onClick={() => setAsking(false)}>{t("cancel")}</button>
            <button className="btn wine" disabled={m.resolver.isPending} onClick={save} data-testid="resolver-confirm">{t("lb_resolverDo")}</button></>}>
          <div style={{ display: "grid", gap: 10 }}>
            <p style={{ margin: 0 }}>{t("lb_resolverAskHint")}</p>
            <p style={{ margin: 0 }}>{t("lb_resolverOld")}: <span className="code" dir="ltr" style={{ overflowWrap: "anywhere" }}>{st.data.resolver_url}</span></p>
            <p style={{ margin: 0 }}>{t("lb_resolverNew")}: <b className="code" dir="ltr" style={{ overflowWrap: "anywhere" }}>{cur}</b></p>
            <a className="btn" style={{ justifySelf: "start" }} href={qrUrl(cur, sampleId)} target="_blank" rel="noopener noreferrer" data-testid="resolver-try"><Icon name="qr" size={16} />{t("lb_resolverTry")}</a>
          </div>
        </Modal>
      )}
    </details>
  );
}

/** Default template of each department and of each equipment category / type ("labels.templates"). */
function DefaultsCard({ templates, depts, types }: { templates: LabelTemplate[]; depts: string[]; types: string[] }) {
  const { t, lang } = useI18n(); const d = useDepartments(); const cat = useCatalog(); const defs = useLabelDefaults(); const m = useLabelMutations(); const toastErr = useErrorToast(); const toast = useToast();
  const [reason, setReason] = useState("");
  if (!depts.length) return null;
  const nm = (c: string) => { const x = d.data?.find((y) => y.code === c); return x ? (lang === "ar" ? x.name_ar : x.name_en) : c; };
  const tn = (c: string) => { const x = cat.data?.find((y) => y.code === c); return x ? `${lang === "ar" ? x.name_ar : x.name_en} · ${c}` : c; };
  const pick = (key: string, value: string, target: { department: string } | { type_code: string }, label: string, none: string) => (
    <Field key={key} label={label}>
      <select className="input" value={value} disabled={reason.trim().length < 3} data-testid={`default-${key}`}
        onChange={async (e) => { try { await m.setDefault.mutateAsync({ ...target, template_id: e.target.value || null, reason: reason.trim() }); toast(t("saved"), "ok"); } catch (err) { toastErr(err); } }}>
        <option value="">{none}</option>
        {templates.filter((x) => x.id !== "builtin").map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
      </select>
    </Field>
  );
  return (
    <details className="card glass no-print" style={{ padding: 12 }} data-testid="defaults-card">
      <summary>{t("lb_deptDefaults")}</summary>
      <p className="code">{t("lb_deptDefaultsHint")}</p>
      <Field label={t("lb_reason")}><input className="input" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="defaults-reason" /></Field>
      <div className="g2">{depts.map((c) => pick(c, defs.data?.dept[c] ?? "", { department: c }, nm(c), t("lb_generalDefault")))}</div>
      {types.length > 0 && <>
        <p className="lbl-sec">{t("lb_typeDefaults")}</p>
        <div className="g2">{types.map((c) => pick(`type-${c}`, defs.data?.type[c] ?? "", { type_code: c }, tn(c), t("lb_inherit")))}</div>
      </>}
    </details>
  );
}

/** Equipment QR labels: choose a branch, the units and a template (or each department's default); the preview is exactly what prints. */
export default function Labels() {
  const { t, nf } = useI18n(); const { staff } = useAuth(); const can = useCan();
  const [params, setParams] = useSearchParams();
  const store = params.get("store") ?? "";
  const stores = useStores(); const data = useLabelData(store || null); const tpls = useLabelTemplates(); const defs = useLabelDefaults(); const m = useLabelMutations(); const cat = useCatalog();
  const toastErr = useErrorToast(); const confirmBox = useConfirm(); const toast = useToast();
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [tplId, setTplId] = useState<string>("auto");
  const [design, setDesign] = useState<{ tpl: LabelTemplate; copy?: boolean } | null>(null);
  const [pick, setPick] = useState<{ copy: boolean } | null>(null);
  const list = useMemo(() => [...(data.data?.units ?? [])].sort(sortUnits), [data.data]);
  const tplList = useMemo(() => tpls.data?.list ?? [BUILTIN_TEMPLATE], [tpls.data]);
  const general = tplList.find((x) => x.is_default) ?? tplList[0];
  const chosen = tplId === "auto" ? null : tplList.find((x) => x.id === tplId) ?? general;
  // the template of each unit: the chosen one, or (auto) its type's / category's / department's default, else the general default
  const parentOf = useMemo(() => { const m2 = new Map((cat.data ?? []).map((x) => [x.code, x.parent_code])); return (c: string) => m2.get(c) ?? null; }, [cat.data]);
  const groups = useMemo(() => {
    const g = new Map<string, { tpl: LabelTemplate; units: LabelUnit[] }>();
    for (const u of list) {
      if (skip.has(u.id)) continue;
      const tpl = chosen ?? tplList.find((x) => x.id === defaultTemplateOf(u, defs.data, parentOf)) ?? general;
      if (!g.has(tpl.id)) g.set(tpl.id, { tpl, units: [] });
      g.get(tpl.id)!.units.push(u);
    }
    return [...g.values()];
  }, [list, skip, chosen, defs.data, tplList, general, parentOf]);
  const shownCount = groups.reduce((n, g) => n + g.units.length, 0);
  const canDesign = can("labels.templates") && !!tpls.data?.saved;
  const cur = stores.data?.find((s) => s.store_code === store);
  const resolver = data.data?.resolver ?? "";
  useEffect(() => { setSkip(new Set()); }, [store]);
  // labels never print with a guessed template: templates, defaults and the catalog (category defaults) must be loaded
  const ready = !!tpls.data && !!defs.data && !!cat.data;
  // "automatic": edit the template the labels really use; several (or none yet) → ask which
  const editable = chosen ? [chosen] : groups.length ? groups.map((g) => g.tpl) : tplList;
  const openDesigner = (copy: boolean) => (editable.length === 1 ? setDesign({ tpl: editable[0], copy }) : setPick({ copy }));
  const pagesTotal = groups.reduce((n, g) => n + Math.ceil(g.units.length / perPage(g.tpl.spec)), 0);
  const unitDepts = [...new Set(list.map((u) => u.category))];
  // the types of the branch's units and every category above them
  const unitTypes = useMemo(() => { const out: string[] = []; for (const u of list) for (let c: string | null = u.type_code; c && !out.includes(c); c = parentOf(c)) out.push(c); return out; }, [list, parentOf]);
  // each template prints on its own paper size (named pages); margin 0 — the template's margins are inside the page
  const pageCss = groups.map((g, i) => `@page lp${i}{size:${g.tpl.spec.page.w}mm ${g.tpl.spec.page.h}mm;margin:0}`).join("")
    + (groups[0] ? `@page{size:${groups[0].tpl.spec.page.w}mm ${groups[0].tpl.spec.page.h}mm;margin:0}` : "");

  return (
    <Shell title={t("labels")} actions={store && ready && shownCount ? <button className="btn pri" onClick={() => window.print()} data-testid="print"><Icon name="report" size={16} />{t("print")} ({nf(shownCount)})</button> : undefined}>
      <style>{`@media print{${pageCss}}`}</style>
      {confirmBox.node}
      <div className="no-print" style={{ display: "grid", gap: 10, marginBottom: 12, maxWidth: 820 }}>
        <div className="g2">
          <Field label={t("chooseBranch")}>
            <select className="input" value={store} onChange={(e) => setParams(e.target.value ? { store: e.target.value } : {})} data-testid="label-branch">
              <option value="">{t("chooseBranch")}</option>
              {stores.data?.filter((s) => s.active).map((s) => <option key={s.store_code} value={s.store_code}>{s.name} · {s.store_code}</option>)}
            </select>
          </Field>
          <Field label={t("lb_template")}>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              <select className="input" style={{ flex: "1 1 260px" }} value={tplId} onChange={(e) => setTplId(e.target.value)} data-testid="label-template">
                <option value="auto">{t("lb_auto")}</option>
                {tplList.map((x) => <option key={x.id} value={x.id}>{x.name}{x.is_default ? ` (${t("defaultView")})` : ""}</option>)}
              </select>
              {canDesign && <button className="iconbtn" disabled={!ready} onClick={() => openDesigner(false)} aria-label={t("lb_edit")} data-testid="tpl-edit"><Icon name="settings" size={16} /></button>}
              {canDesign && <button className="iconbtn" disabled={!ready} onClick={() => openDesigner(true)} aria-label={t("lb_duplicate")} data-testid="tpl-duplicate"><Icon name="report" size={16} /></button>}
              {canDesign && <button className="iconbtn" onClick={() => setDesign({ tpl: { ...BUILTIN_TEMPLATE, spec: presetSpec("plate") } })} aria-label={t("lb_new")} data-testid="tpl-new"><Icon name="plus" size={16} /></button>}
              {canDesign && chosen && chosen.id !== "builtin" && !chosen.is_default && <button className="iconbtn" aria-label={t("lb_archive")} data-testid="tpl-archive"
                onClick={async () => { const r = await confirmBox.askText(`${t("lb_archive")}: ${chosen.name}`, { label: t("lb_reason"), min: 3, danger: true }); if (r) { try { await m.archive.mutateAsync({ id: chosen.id, reason: r }); setTplId("auto"); toast(t("saved"), "ok"); } catch (e) { toastErr(e); } } }}><Icon name="x" size={16} /></button>}
            </div>
          </Field>
        </div>
        {stores.error ? <ErrorBox error={stores.error} onRetry={() => stores.refetch()} />
          : stores.data && !stores.data.length && <div className="banner warn" style={{ margin: 0 }} data-testid="label-no-branches">{t("ac_lbNoBranches")}</div>}
        <p className="code" style={{ margin: 0 }} data-testid="label-summary">
          {ready && groups.map((g) => `${g.tpl.name}: ${g.tpl.spec.page.w}×${g.tpl.spec.page.h} mm · ${g.tpl.spec.label.cols}×${g.tpl.spec.label.rows} · ${g.tpl.spec.label.w}×${g.tpl.spec.label.h} mm`).join(" | ")}
          {ready && shownCount > 0 && <> · <b className="num">{nf(shownCount)}</b> {t("lb_labels")} / <b className="num">{nf(pagesTotal)}</b> {t("lb_pages")}</>}
        </p>
        <div className="banner" style={{ margin: 0 }} data-testid="print-hint">{t("lb_printHint")}</div>
        {cur && <p className="code" style={{ margin: 0 }}>{t("labelsHint")} {staff?.role === "admin" ? <Link to={`/admin/branch/${cur.store_code}`}>{cur.name}</Link> : <b>{cur.name}</b>}</p>}
        {list.length > 0 && (
          <div className="chips" aria-label={t("labelsPick")}>
            {list.map((u) => (
              <button key={u.id} type="button" className="chip num" aria-pressed={!skip.has(u.id)}
                onClick={() => setSkip((s) => { const n = new Set(s); if (n.has(u.id)) n.delete(u.id); else n.add(u.id); return n; })}>{u.label}</button>
            ))}
          </div>
        )}
        {canDesign && ready && <DefaultsCard templates={tplList} depts={unitDepts} types={unitTypes} />}
        {staff?.role === "admin" && <ResolverCard sampleId={list[0]?.id ?? "00000000-0000-4000-8000-000000000000"} />}
      </div>
      {!store && ready ? <Empty text={t("chooseBranch")} /> : !store ? <Loaded of={[tpls, defs, cat]}>{() => null}</Loaded> : data.isLoading ? <Loading /> : data.error ? <ErrorBox error={data.error} /> : !shownCount ? <Empty text={t("noEquipment")} /> : (
        <Loaded of={[tpls, defs, cat]}>{() => <FitWidth>
          {groups.map((g, i) => <Sheets key={g.tpl.id} units={g.units} all={list} s={g.tpl.spec} resolver={resolver} pageName={`lp${i}`} testId={i === 0 ? "plates" : `plates-${i}`} />)}
        </FitWidth>}</Loaded>
      )}
      {pick && (
        <Modal title={t("lb_pickTpl")} onClose={() => setPick(null)}>
          <p style={{ marginTop: 0 }}>{t("lb_pickTplHint")}</p>
          <div className="acct-sheet">
            {editable.map((x) => <button key={x.id} type="button" className="acct-row" data-testid={`pick-tpl-${x.id}`} onClick={() => { setPick(null); setDesign({ tpl: x, copy: pick.copy }); }}><span>{x.name}</span></button>)}
          </div>
        </Modal>
      )}
      {design && <Designer tpl={design.tpl} copy={design.copy} resolver={resolver || "https://talabat-maintenan.mafsm1133.workers.dev"} onClose={() => setDesign(null)} />}
    </Shell>
  );
}
