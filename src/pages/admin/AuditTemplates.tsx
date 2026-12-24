import { useRef, useState } from "react";
import { TypeName } from "../../components/TypeName";
import { useCatalog, useTypeName } from "../../lib/catalog";
import { Shell } from "../../components/Shell";
import { Empty, ErrorBox, Field, Loading, Modal, useConfirm, useErrorToast, useToast } from "../../components/ui";
import { Icon } from "../../components/icons";
import { latinDigits } from "../../lib/auth";
import { qm } from "../../lib/fill";
import { useI18n, type TKey } from "../../lib/i18n";
import { TEMPLATE_KINDS, canFail, photoRuleFor, useAuditTemplates, useTemplateMutations, type AnswerType, type AuditTemplate, type PhotoRule, type TemplateItem } from "../../lib/audits";
import { type AssetCategory, type AssetType } from "../../lib/types";
import { useDepartments } from "../../lib/filters";

const ANSWERS: AnswerType[] = ["pass_fail", "number", "text", "choice"];
const PHOTOS: PhotoRule[] = ["none", "optional", "required", "on_fail"];
const blankItem = (): TemplateItem => ({ label_ar: "", label_en: "", answer: "pass_fail", choices: null, unit: null, min_value: null, max_value: null, required: true, photo: "on_fail", note_on_fail: true });

/** Admin: build the checklists technicians use for audits. No code change is needed to add, edit, reorder or switch off a check. */
export default function AuditTemplates() {
  const { t, lang } = useI18n(); const tpls = useAuditTemplates(); const { save, remove } = useTemplateMutations();
  const toast = useToast(); const toastErr = useErrorToast(); const { ask, node } = useConfirm();
  const [edit, setEdit] = useState<AuditTemplate | "new" | null>(null);
  async function toggle(x: AuditTemplate) {
    try {
      await save.mutateAsync({ ...x, active: !x.active, items: x.audit_template_items ?? [] });
      toast(t("saved"), "ok");
    } catch (e) { toastErr(e); }
  }
  const typeName = useTypeName(); const depts = useDepartments();
  const deptName = (c: string) => { const d = depts.data?.find((x) => x.code === c); return d ? (lang === "ar" ? d.name_ar : d.name_en) : t(c === "ac" ? "acEquipment" : "fridgeEquipment"); };
  async function del(x: AuditTemplate) {
    if (!(await ask(`${t("deleteConfirm")} ${lang === "ar" ? x.name_ar : x.name_en}${qm(lang)}`, true))) return;
    try { await remove.mutateAsync(x.id); toast(t("deleted"), "ok"); } catch (e) { toastErr(e); }
  }
  return (
    <Shell title={t("auditTemplates")} actions={<button className="btn pri" onClick={() => setEdit("new")} data-testid="new-template"><Icon name="plus" size={16} />{t("newTemplate")}</button>}>
      <p className="muted" style={{ marginTop: 0 }}>{t("tplUsedHint")}</p>
      {tpls.isLoading ? <Loading /> : tpls.error ? <ErrorBox error={tpls.error} onRetry={() => tpls.refetch()} /> : !tpls.data?.length ? <Empty /> : (
        <div className="rowlist" data-testid="template-list">
          {tpls.data.map((x) => (
            <div key={x.id} className="rowitem" style={{ opacity: x.active ? 1 : 0.6 }}>
              <span style={{ minWidth: 0 }}>
                <b>{lang === "ar" ? x.name_ar : x.name_en}</b> {!x.active && <span className="pill p-none">{t("tplInactive")}</span>}
                <br /><span className="code">{t(`tk_${x.kind}` as TKey)} · {x.discipline ? deptName(x.discipline) : t("tplAnySection")}
                  {x.type_codes?.length ? ` · ${x.type_codes.map((c) => typeName(c)).join("، ")}` : ""} · {t("itemsCount")}: {x.audit_template_items?.length ?? 0}
                  {x.requires_review ? ` · ${t("tplReview")}` : ""}</span>
              </span>
              <span style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <button className="btn" onClick={() => setEdit(x)}>{t("edit")}</button>
                <button className="btn" onClick={() => toggle(x)}>{x.active ? t("deactivate") : t("activate")}</button>
                <button className="btn danger" onClick={() => del(x)}>{t("delete")}</button>
              </span>
            </div>
          ))}
        </div>
      )}
      {edit && <TemplateEditor tpl={edit === "new" ? null : edit} onClose={() => setEdit(null)} />}
      {node}
    </Shell>
  );
}

/** Keeps what is typed ("-", "2.") on screen and reports the number, so -18 and 2.5 can be typed normally. */
function DecimalInput({ value, onChange }: { value: number | null; onChange: (v: number | null) => void }) {
  const [text, setText] = useState(value == null ? "" : String(value));
  const parse = (v: string) => (v.trim() === "" || !Number.isFinite(Number(v)) ? null : Number(v));
  if (parse(text) !== value) setText(value == null ? "" : String(value));   // another item moved into this place (reorder, delete)
  return <input className="input num" dir="ltr" inputMode="text" value={text} aria-invalid={text.trim() !== "" && parse(text) === null}
    onChange={(e) => { const v = latinDigits(e.target.value).replace(/[^\d.-]/g, ""); setText(v); onChange(parse(v)); }} />;
}

function TemplateEditor({ tpl, onClose }: { tpl: AuditTemplate | null; onClose: () => void }) {
  const { t } = useI18n(); const { save } = useTemplateMutations(); const toast = useToast(); const toastErr = useErrorToast();
  const [f, setF] = useState({
    name_ar: tpl?.name_ar ?? "", name_en: tpl?.name_en ?? "", description: tpl?.description ?? "", kind: tpl?.kind ?? "checklist",
    discipline: (tpl?.discipline ?? "") as AssetCategory | "", type_codes: (tpl?.type_codes ?? []) as AssetType[], requires_review: tpl?.requires_review ?? true,
    active: tpl?.active ?? true, sort: tpl?.sort ?? 0,
  });
  const [items, setItems] = useState<TemplateItem[]>(() => (tpl?.audit_template_items?.length ? tpl.audit_template_items.map((i) => ({ ...i })) : [blankItem()]));
  const [tried, setTried] = useState(false);
  const upd = (i: number, p: Partial<TemplateItem>) => setItems(items.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const move = (i: number, d: -1 | 1) => { const j = i + d; if (j < 0 || j >= items.length) return; const n = [...items]; [n[i], n[j]] = [n[j], n[i]]; setItems(n); };
  const cat = useCatalog(); const depts = useDepartments(); const { lang } = useI18n();
  const unitDepts = (depts.data ?? []).filter((d) => d.active && d.source === "assets");
  // the equipment types of the chosen department (or of every unit department), from the admin-managed catalog
  const types: AssetType[] = (cat.data ?? []).filter((n) => n.kind === "type" && n.active && (f.discipline ? n.department === f.discipline : unitDepts.some((d) => d.code === n.department))).map((n) => n.code);
  // a type switched off (or moved) stays on the template until the admin takes it off: dropping it here could leave "every type"
  const shownTypes = [...types, ...f.type_codes.filter((c) => !types.includes(c))];
  const fewChoices = (x: TemplateItem) => x.answer === "choice" && (x.choices ?? []).filter((c) => c.trim()).length < 2;
  const badLimits = (x: TemplateItem) => x.min_value != null && x.max_value != null && x.min_value > x.max_value;
  const itemBad = (x: TemplateItem) => !x.label_ar.trim() || !x.label_en.trim() || fewChoices(x) || badLimits(x);
  const form = useRef<HTMLDivElement>(null);
  const bad = !f.name_ar.trim() || !f.name_en.trim() || items.length === 0 || items.some(itemBad);
  async function submit() {
    setTried(true);
    if (bad) {
      toast(t("au_tplMissing"), "bad");
      setTimeout(() => form.current?.querySelector(".err")?.scrollIntoView({ block: "center" }));   // after the messages are drawn
      return;
    }
    try {
      await save.mutateAsync({ id: tpl?.id ?? null, ...f, discipline: f.discipline || null,
        items: items.map((x) => ({ ...x, photo: photoRuleFor(x.answer, x.photo), choices: x.answer === "choice" ? (x.choices ?? []).map((c) => c.trim()).filter(Boolean) : null,
          unit: x.answer === "number" ? x.unit : null, min_value: x.answer === "number" ? x.min_value : null, max_value: x.answer === "number" ? x.max_value : null })) });
      toast(t("saved"), "ok"); onClose();
    } catch (e) { toastErr(e); }
  }
  return (
    <Modal title={tpl ? t("editTemplate") : t("newTemplate")} onClose={onClose} wide
      footer={<><button className="btn" onClick={onClose}>{t("cancel")}</button><button className="btn pri" disabled={save.isPending} onClick={submit} data-testid="save-template">{t("save")}</button></>}>
      <div style={{ display: "grid", gap: 12 }} data-testid="template-editor" ref={form}>
        <div className="grid g2">
          <Field label={t("nameAr")} error={tried && !f.name_ar.trim() ? t("required") : undefined}><input className="input" maxLength={120} value={f.name_ar} onChange={(e) => setF({ ...f, name_ar: e.target.value })} /></Field>
          <Field label={t("nameEn")} error={tried && !f.name_en.trim() ? t("required") : undefined}><input className="input" dir="ltr" maxLength={120} value={f.name_en} onChange={(e) => setF({ ...f, name_en: e.target.value })} /></Field>
          <Field label={t("tplKind")}>
            <select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as typeof f.kind })}>
              {TEMPLATE_KINDS.map((k) => <option key={k} value={k}>{t(`tk_${k}` as TKey)}</option>)}
            </select>
          </Field>
          <Field label={t("tplSection")}>
            <select className="input" value={f.discipline} onChange={(e) => setF({ ...f, discipline: e.target.value as typeof f.discipline, type_codes: [] })}>
              <option value="">{t("tplAnySection")}</option>
              {unitDepts.map((d) => <option key={d.code} value={d.code}>{lang === "ar" ? d.name_ar : d.name_en}</option>)}
            </select>
          </Field>
        </div>
        <div className="q" style={{ margin: 0 }}>{t("tplTypes")}</div>
        {(cat.error || depts.error) && <ErrorBox error={cat.error ?? depts.error} onRetry={() => { void cat.refetch(); void depts.refetch(); }} />}
        <div className="chips" data-testid="tpl-types">
          {shownTypes.map((c) => (
            <button key={c} type="button" className="chip" aria-pressed={f.type_codes.includes(c)}
              onClick={() => setF({ ...f, type_codes: f.type_codes.includes(c) ? f.type_codes.filter((x) => x !== c) : [...f.type_codes, c] })}><TypeName code={c} />{cat.data?.some((n) => n.code === c && !n.active) ? ` (${t("tplInactive")})` : ""}</button>
          ))}
        </div>
        <label className="check"><input type="checkbox" checked={f.requires_review} onChange={(e) => setF({ ...f, requires_review: e.target.checked })} />{t("tplReview")}</label>
        <label className="check"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />{t("active")}</label>

        <h3 style={{ margin: "8px 0 0" }}>{t("templateItems")}</h3>
        {items.map((x, i) => (
          <section key={x.id ?? `n${i}`} className="card" style={{ padding: 12, display: "grid", gap: 8, borderColor: tried && itemBad(x) ? "var(--alarm)" : undefined }} data-testid={`tpl-item-${i + 1}`}>
            <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
              <b className="num">{i + 1}.</b>
              <button type="button" className="btn" style={{ minHeight: 32, padding: "2px 10px" }} disabled={i === 0} onClick={() => move(i, -1)} aria-label={t("moveUp")}>↑</button>
              <button type="button" className="btn" style={{ minHeight: 32, padding: "2px 10px" }} disabled={i === items.length - 1} onClick={() => move(i, 1)} aria-label={t("moveDown")}>↓</button>
              <button type="button" className="btn danger" style={{ minHeight: 32, padding: "2px 10px", marginInlineStart: "auto" }} disabled={items.length === 1}
                onClick={() => setItems(items.filter((_, j) => j !== i))}>{t("delete")}</button>
            </div>
            <div className="grid g2">
              <Field label={t("labelAr")} error={tried && !x.label_ar.trim() ? t("required") : undefined}><input className="input" maxLength={200} value={x.label_ar} onChange={(e) => upd(i, { label_ar: e.target.value })} /></Field>
              <Field label={t("labelEn")} error={tried && !x.label_en.trim() ? t("required") : undefined}><input className="input" dir="ltr" maxLength={200} value={x.label_en} onChange={(e) => upd(i, { label_en: e.target.value })} /></Field>
              <Field label={t("answerType")}>
                <select className="input" value={x.answer} onChange={(e) => upd(i, { answer: e.target.value as AnswerType, choices: e.target.value === "choice" ? (x.choices ?? ["", ""]) : null })}>
                  {ANSWERS.map((a) => <option key={a} value={a}>{t(`at_${a}` as TKey)}</option>)}
                </select>
              </Field>
              <Field label={t("photoRule")}>
                <select className="input" value={photoRuleFor(x.answer, x.photo)} onChange={(e) => upd(i, { photo: e.target.value as PhotoRule })}>
                  {PHOTOS.filter((a) => a !== "on_fail" || canFail(x.answer)).map((a) => <option key={a} value={a}>{t(`ph_${a}` as TKey)}</option>)}
                </select>
              </Field>
            </div>
            {x.answer === "choice" && (
              <Field label={t("choicesHint")} error={tried && fewChoices(x) ? t("au_choicesMin") : undefined}>
                <textarea className="input" rows={3} value={(x.choices ?? []).join("\n")} onChange={(e) => upd(i, { choices: e.target.value.split("\n").slice(0, 12) })} />
              </Field>
            )}
            {x.answer === "number" && (
              <>
                <div className="grid g3">
                  <Field label={t("unitLbl")}><input className="input" dir="ltr" maxLength={20} value={x.unit ?? ""} onChange={(e) => upd(i, { unit: e.target.value || null })} /></Field>
                  <Field label={t("minLbl")}><DecimalInput value={x.min_value} onChange={(v) => upd(i, { min_value: v })} /></Field>
                  <Field label={t("maxLbl")}><DecimalInput value={x.max_value} onChange={(v) => upd(i, { max_value: v })} /></Field>
                </div>
                {tried && badLimits(x) && <span className="err">{t("au_limitsSwapped")}</span>}
                <p className="code" style={{ margin: 0 }}>{t("rangeHint")}</p>
              </>
            )}
            <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
              <label className="check"><input type="checkbox" checked={x.required} onChange={(e) => upd(i, { required: e.target.checked })} />{t("requiredLbl")}</label>
              {canFail(x.answer) && (
                <label className="check"><input type="checkbox" checked={x.note_on_fail} onChange={(e) => upd(i, { note_on_fail: e.target.checked })} />{t("noteOnFail")}</label>
              )}
            </div>
          </section>
        ))}
        <button type="button" className="btn" onClick={() => setItems([...items, blankItem()])} disabled={items.length >= 60} data-testid="add-item"><Icon name="plus" size={16} />{t("addItem")}</button>
      </div>
    </Modal>
  );
}
