import { useState } from "react";
import { ErrorBox, Field, Loading, Modal, useConfirm, useErrorToast, useToast } from "../../components/ui";
import { Icon } from "../../components/icons";
import { qm } from "../../lib/fill";
import { useI18n } from "../../lib/i18n";
import { useDepartments } from "../../lib/filters";
import { activeBelow, catalogTree, useCatalog, useCatalogMutations, type CatalogNode } from "../../lib/catalog";

const CODE = /^[A-Z]{2,10}$/;

/**
 * Admin: the equipment catalog. One tree per department: categories / systems / sub-categories ('group') and the
 * equipment types units are registered as ('type'). Nothing here needs a code change: add, rename, move, switch off,
 * or delete what is unused. The database guards the rules (no loops, same department, built-ins kept, types in use kept).
 */
export function CatalogEditor() {
  const { t, lang } = useI18n(); const cat = useCatalog(); const depts = useDepartments();
  const unitDepts = (depts.data ?? []).filter((d) => d.active && d.source !== "fire");
  const [dept, setDept] = useState<string>("");
  const cur = dept || unitDepts.find((d) => d.code === "electrical")?.code || unitDepts[0]?.code || "";
  const [edit, setEdit] = useState<CatalogNode | "new-group" | "new-type" | null>(null);
  const { update, remove } = useCatalogMutations(); const toast = useToast(); const toastErr = useErrorToast(); const { ask, node: confirmNode } = useConfirm();
  if (cat.isLoading || depts.isLoading) return <Loading />;
  if (cat.error || depts.error) return <ErrorBox error={cat.error ?? depts.error} onRetry={() => { cat.refetch(); depts.refetch(); }} />;
  const tree = catalogTree(cat.data ?? [], cur);
  const nm = (n: CatalogNode) => (lang === "ar" ? n.name_ar : n.name_en);
  async function toggle(n: CatalogNode) {
    if (n.active) {
      const below = n.kind === "group" ? activeBelow(cat.data ?? [], n.code) : [];
      const text = t(n.kind === "group" ? "cat_offGroup" : "cat_offType").replace("{name}", nm(n));
      if (!(await ask(below.length ? `${text} ${t("cat_offBelow")} ${below.map(nm).join(lang === "ar" ? "، " : ", ")}.` : text, true))) return;
    }
    try { await update.mutateAsync({ code: n.code, active: !n.active }); toast(t("saved"), "ok"); } catch (e) { toastErr(e); }
  }
  async function del(n: CatalogNode) {
    if (!(await ask(`${t("deleteConfirm")} ${nm(n)}${qm(lang)}`, true))) return;
    try { await remove.mutateAsync(n.code); toast(t("deleted"), "ok"); } catch (e) { toastErr(e); }
  }
  return (
    <div style={{ display: "grid", gap: 12 }} data-testid="catalog">
      <p className="code" style={{ margin: 0 }}>{t("cat_hint")}</p>
      <div className="segpills" role="group" aria-label={t("departments")}>
        {unitDepts.map((d) => (
          <button key={d.code} type="button" aria-pressed={cur === d.code} onClick={() => setDept(d.code)} data-testid={`cat-dept-${d.code}`}>
            <Icon name={d.icon} size={14} />{lang === "ar" ? d.name_ar : d.name_en}
          </button>
        ))}
      </div>
      <section className="card glass" style={{ padding: 14 }}>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
          <button className="btn" onClick={() => setEdit("new-group")} data-testid="cat-add-group"><Icon name="plus" size={16} />{t("cat_addGroup")}</button>
          <button className="btn pri" onClick={() => setEdit("new-type")} data-testid="cat-add-type"><Icon name="plus" size={16} />{t("cat_addType")}</button>
        </div>
        {tree.length === 0 ? <p className="muted" data-testid="cat-empty">{t("cat_empty")}</p> : (
          <div className="rowlist" data-testid={`cat-tree-${cur}`}>
            {tree.map(({ node: n, depth }) => (
              <div key={n.code} className="rowitem" style={{ paddingInlineStart: 12 + depth * 22, opacity: n.active ? 1 : 0.6 }} data-testid={`cat-${n.code}`}>
                <span style={{ display: "flex", gap: 8, alignItems: "center", minWidth: 0, flexWrap: "wrap" }}>
                  <Icon name={n.kind === "group" ? "zones" : "wrench"} size={16} />
                  <b>{nm(n)}</b><span className="code">{n.code}</span>
                  <span className={`pill ${n.kind === "group" ? "p-info" : "p-none"}`}>{t(n.kind === "group" ? "cat_group" : "cat_type")}</span>
                  {n.kind === "type" && <span className="code">1–{n.max_number}</span>}
                  {n.builtin && <span className="pill p-none">{t("builtinDept")}</span>}
                  {!n.active && <span className="pill p-warn">{t("inactive")}</span>}
                </span>
                <span style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <button className="btn sm" onClick={() => setEdit(n)} aria-label={`${t("edit")}: ${nm(n)}`} data-testid={`cat-edit-${n.code}`}><Icon name="settings" size={14} />{t("edit")}</button>
                  <button className="btn sm" onClick={() => toggle(n)} aria-label={`${n.active ? t("deactivate") : t("activate")}: ${nm(n)}`} data-testid={`cat-toggle-${n.code}`}>
                    <Icon name={n.active ? "x" : "check"} size={14} />{n.active ? t("deactivate") : t("activate")}</button>
                  {!n.builtin && <button className="btn sm danger" onClick={() => del(n)} aria-label={`${t("delete")}: ${nm(n)}`} data-testid={`cat-del-${n.code}`}><Icon name="trash" size={14} />{t("delete")}</button>}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
      {edit && <NodeForm dept={cur} node={typeof edit === "string" ? null : edit} kind={edit === "new-group" ? "group" : edit === "new-type" ? "type" : (edit as CatalogNode).kind}
        all={cat.data ?? []} onClose={() => setEdit(null)} />}
      {confirmNode}
    </div>
  );
}

function NodeForm({ dept, node, kind, all, onClose }: { dept: string; node: CatalogNode | null; kind: "group" | "type"; all: CatalogNode[]; onClose: () => void }) {
  const { t, lang } = useI18n(); const { create, update } = useCatalogMutations(); const toast = useToast(); const toastErr = useErrorToast();
  const [f, setF] = useState({ code: node?.code ?? "", name_ar: node?.name_ar ?? "", name_en: node?.name_en ?? "", parent_code: node?.parent_code ?? "",
    max_number: node?.max_number ?? 99, sort: node?.sort ?? 100 });
  // a node can sit under any category of its department except itself and its own descendants
  const below = new Set<string>(); if (node) { const walk = (c: string) => all.filter((x) => x.parent_code === c).forEach((x) => { below.add(x.code); walk(x.code); }); walk(node.code); }
  const parents = all.filter((x) => x.department === dept && x.kind === "group" && x.code !== node?.code && !below.has(x.code));
  const ok = CODE.test(f.code) && f.name_ar.trim() && f.name_en.trim() && (kind === "group" || (f.max_number >= 1 && f.max_number <= 9999));
  async function save() {
    const row = { code: f.code, department: dept, kind, parent_code: f.parent_code || null, name_ar: f.name_ar.trim(), name_en: f.name_en.trim(),
      max_number: kind === "type" ? f.max_number : 99, sort: f.sort, active: node?.active ?? true };
    try { if (node) await update.mutateAsync(row); else await create.mutateAsync(row); toast(t("saved"), "ok"); onClose(); } catch (e) { toastErr(e); }
  }
  return (
    <Modal title={node ? `${t("edit")}: ${lang === "ar" ? node.name_ar : node.name_en}` : t(kind === "group" ? "cat_addGroup" : "cat_addType")} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>{t("cancel")}</button>
        <button className="btn pri" disabled={!ok || create.isPending || update.isPending} onClick={save} data-testid="cat-save">{t("save")}</button></>}>
      <div style={{ display: "grid", gap: 12 }}>
        <Field label={t("cat_code")} hint={t("cat_codeHint")} error={f.code && !CODE.test(f.code) ? "A–Z" : undefined}>
          <input className="input" dir="ltr" value={f.code} disabled={!!node} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 10) })} data-testid="cat-code" />
        </Field>
        <div className="g3">
          <Field label={t("deptNameAr")}><input className="input" maxLength={80} value={f.name_ar} onChange={(e) => setF({ ...f, name_ar: e.target.value })} data-testid="cat-ar" /></Field>
          <Field label={t("deptNameEn")}><input className="input" dir="ltr" maxLength={80} value={f.name_en} onChange={(e) => setF({ ...f, name_en: e.target.value })} data-testid="cat-en" /></Field>
        </div>
        <Field label={t("cat_parent")}>
          <select className="input" value={f.parent_code} onChange={(e) => setF({ ...f, parent_code: e.target.value })} data-testid="cat-parent">
            <option value="">{t("cat_top")}</option>
            {parents.map((p) => <option key={p.code} value={p.code}>{lang === "ar" ? p.name_ar : p.name_en} ({p.code})</option>)}
          </select>
        </Field>
        {kind === "type" && (
          <Field label={t("cat_max")} hint={t("cat_maxHint")}>
            <input className="input num" type="number" min={1} max={9999} value={f.max_number} onChange={(e) => setF({ ...f, max_number: Math.trunc(Number(e.target.value)) })} data-testid="cat-max" />
          </Field>
        )}
        <Field label={t("cat_sort")}><input className="input num" type="number" value={f.sort} onChange={(e) => setF({ ...f, sort: Math.trunc(Number(e.target.value)) })} /></Field>
      </div>
    </Modal>
  );
}
