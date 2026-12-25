import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Shell } from "../../components/Shell";
import { Empty, Field, Loaded, useErrorToast, useToast } from "../../components/ui";
import { Icon } from "../../components/icons";
import { fetchAll, logEvent, rpc, useEquipmentTypes, useInvalidate, useSettings } from "../../lib/api";
import { supabase } from "../../lib/supabase";
import { useSettingsDraft } from "../../lib/settingsDraft";
import { useI18n, type TKey } from "../../lib/i18n";
import { errorText } from "../../lib/errors";
import { download } from "../../lib/csv";
import type { EquipmentType } from "../../lib/types";
import { EqIcon, ICON_KEYS } from "../../components/EqIcon";
import { Modal, useConfirm } from "../../components/ui";
import { useResetSettings } from "../../lib/audits";

const inRange = (v: unknown, min: number, max: number) => String(v).trim() !== "" && Number.isInteger(Number(v)) && Number(v) >= min && Number(v) <= max;

const TEXT_KEYS = ["app_name_ar", "app_name_en", "login_message_ar", "login_message_en"] as const;

export default function Settings() {
  const { t } = useI18n();
  const settings = useSettings(); const inv = useInvalidate();
  const toast = useToast(); const toastErr = useErrorToast();
  const { f, set, changed, save } = useSettingsDraft([...TEXT_KEYS, "overdue_days", "session_idle_minutes", "require_remarks_on_issue", "tech_store_scope"]);
  const [busy, setBusy] = useState(false);
  const badDays = !inRange(f.overdue_days ?? 7, 1, 60), badIdle = !inRange(f.session_idle_minutes ?? 480, 5, 1440);
  const noName = (k: string) => k.startsWith("app_name") && settings.data?.[k] !== undefined && !String(f[k] ?? "").trim();
  const invalid = badDays || badIdle || TEXT_KEYS.some(noName);

  async function saveSettings() {
    setBusy(true);
    try {
      await save((k, v) => k === "overdue_days" || k === "session_idle_minutes" ? Number(v) : k === "require_remarks_on_issue" ? v === true
        : k === "tech_store_scope" ? (v === "zone" ? "zone" : "assigned") : String(v ?? "").slice(0, 200));
      await inv("settings", "public-settings", "store-status", "dashboard", "stores"); toast(t("saved"), "ok");
    } catch (e) { toastErr(e); }
    setBusy(false);
  }
  async function backup() {
    setBusy(true);
    try {
      const tables: [string, string][] = [["zones", "id"], ["staff", "id"], ["stores", "store_code"], ["store_equipment", "store_code"],
        ["equipment_types", "code"], ["store_items", "store_code,type_code"], ["app_settings", "key"], ["inspections", "id"],
        ["inspection_items", "inspection_id,type_code"], ["issues", "id"], ["issue_events", "id"], ["issue_photos", "id"],
        ["departments", "code"], ["asset_types", "code"], ["assets", "id"], ["asset_transfers", "id"], ["zone_technicians", "zone_id,staff_id,discipline"], ["asset_faults", "id"], ["asset_fault_events", "id"],
        ["asset_maintenance", "id"], ["asset_audits", "id"], ["asset_photos", "id"], ["maintenance_plans", "type_code"], ["asset_plan_overrides", "asset_id"], ["audit_templates", "id"], ["audit_template_items", "id"],
        ["checklist_audits", "id"], ["checklist_audit_events", "id"], ["manager_scopes", "id"], ["access_roles", "id"], ["role_permissions", "role_id,permission"], ["role_scopes", "id"], ["staff_roles", "staff_id,role_id"],
        ["staff_permissions", "staff_id,permission"], ["staff_scopes", "id"], ["teams", "id"], ["team_members", "id"], ["weekly_snapshots", "week_start,staff_id,discipline"], ["label_templates", "id"]];
      const out: Record<string, unknown> = { exported_at: new Date().toISOString() };
      const counts: Record<string, number> = {};
      for (const [tb, key] of tables) {
        // stable order so paging never skips or repeats rows
        const rows = await fetchAll<unknown>((a, z) => key.split(",").reduce((b, k) => b.order(k), supabase.from(tb).select("*")).range(a, z));
        out[tb] = rows; counts[tb] = rows.length;
      }
      out.row_counts = counts;
      await logEvent("export_backup", counts);
      download(`fire-safety-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(out, null, 1), "application/json");
    } catch (e) { toastErr(e); }
    setBusy(false);
  }

  if (!settings.data) return <Shell title={t("settings")}><Loaded of={[settings]}>{() => null}</Loaded></Shell>;
  const labels: Record<string, Parameters<typeof t>[0]> = { app_name_ar: "appNameAr", app_name_en: "appNameEn", login_message_ar: "loginMsgAr", login_message_en: "loginMsgEn" };

  return (
    <Shell title={t("settings")}>
      <section className="card glass">
        <h3 className="ttl">{t("general")}</h3>
        <div className="grid g2">
          {TEXT_KEYS.map((k) => <Field key={k} label={t(labels[k])} error={noName(k) ? t("required") : undefined}>{k.startsWith("login_message")
            ? <textarea className="input" rows={2} dir={k.endsWith("_en") ? "ltr" : "rtl"} maxLength={200} value={String(f[k] ?? "")} onChange={(e) => set(k, e.target.value.replace(/\n/g, " "))} />
            : <input className="input" dir={k.endsWith("_en") ? "ltr" : "rtl"} maxLength={200} value={String(f[k] ?? "")} onChange={(e) => set(k, e.target.value)} />}</Field>)}
          <Field label={t("overdueDays")} hint={t("st_daysLimit")} error={badDays ? t("st_outOfRange") : undefined}><input className="input num" type="number" aria-invalid={badDays} min={1} max={60} value={String(f.overdue_days ?? 7)} onChange={(e) => set("overdue_days", e.target.value)} /></Field>
          <Field label={t("idleMinutes")} hint={t("st_minutesLimit")} error={badIdle ? t("st_outOfRange") : undefined}><input className="input num" type="number" aria-invalid={badIdle} min={5} max={1440} value={String(f.session_idle_minutes ?? 480)} onChange={(e) => set("session_idle_minutes", e.target.value)} /></Field>
        </div>
        <div className="q">{t("techScope")}</div>
        <div className="chips" role="radiogroup" aria-label={t("techScope")}>
          {(["assigned", "zone"] as const).map((v) => (
            <button key={v} type="button" role="radio" aria-checked={(f.tech_store_scope ?? "assigned") === v} aria-pressed={(f.tech_store_scope ?? "assigned") === v}
              className="chip c-ok" onClick={() => set("tech_store_scope", v)}>{t(v === "zone" ? "scopeZone" : "scopeAssigned")}</button>
          ))}
        </div>
        <p className="code" style={{ margin: "6px 0 10px" }}>{t("techScopeHint")}</p>
        <label className="check"><input type="checkbox" checked={f.require_remarks_on_issue === true} onChange={(e) => set("require_remarks_on_issue", e.target.checked)} />{t("requireRemarks")}</label>
        <div style={{ display: "flex", justifyContent: "flex-end" }}><button className="btn pri" disabled={busy || invalid || !changed.length} onClick={saveSettings} data-testid="general-save">{t("save")}</button></div>
      </section>

      <AuditSettingsCard />
      <EquipmentTypesCard />
      <section className="card glass" style={{ marginTop: 16 }}>
        <h3 className="ttl">{t("backup")}</h3>
        <p className="muted" style={{ marginTop: -6 }}>{t("backupHint")}</p>
        <button className="btn" disabled={busy} onClick={backup} data-testid="backup"><Icon name="download" size={16} />{t("downloadBackup")}</button>
      </section>
    </Shell>
  );
}

/* Equipment types: rename / switch off built-ins, add custom types, delete unused custom types. */
function EquipmentTypesCard() {
  const { t, nf, lang } = useI18n(); const types = useEquipmentTypes(); const inv = useInvalidate(); const toast = useToast(); const toastErr = useErrorToast(); const { ask, node } = useConfirm();
  const qc = useQueryClient();
  // unsaved changes per type: adding, deleting or saving another type reloads the list and must not lose them
  const [edits, setEdits] = useState<Record<string, Partial<EquipmentType>>>({}); const [busy, setBusy] = useState(false); const [adding, setAdding] = useState(false);
  const [problem, setProblem] = useState("");
  const nm = (e: EquipmentType) => (lang === "ar" ? e.name_ar : e.name_en);
  const saved = types.data ?? []; const eq = saved.map((e) => ({ ...e, ...edits[e.code] }));
  const upd = (code: string, patch: Partial<EquipmentType>) => setEdits((m) => ({ ...m, [code]: { ...m[code], ...patch } }));
  const patchOf = (e: EquipmentType) => Object.fromEntries(Object.entries(edits[e.code] ?? {}).filter(([k, v]) => v !== e[k as keyof EquipmentType])) as Partial<EquipmentType>;
  const changed = saved.filter((e) => Object.keys(patchOf(e)).length > 0);
  const blank = eq.some((e) => !e.name_ar.trim() || !e.name_en.trim());

  async function saveAll() {
    setBusy(true); setProblem("");
    let done = 0;
    for (const e of changed) {
      const sent = edits[e.code]; const row = patchOf(e);
      if (row.name_ar !== undefined) row.name_ar = row.name_ar.trim();
      if (row.name_en !== undefined) row.name_en = row.name_en.trim();
      const { data, error } = await supabase.from("equipment_types").update(row).eq("code", e.code).select("code");
      if (error || !data?.length) {   // no row back = the type was deleted meanwhile: nothing was saved
        setProblem(`${t("st_savedCount")} ${nf(done)} / ${nf(changed.length)} — ${t("st_notSaved")} ${nm(e)}: ${errorText(error ?? new Error("NOT_FOUND"), lang)} ${t("st_keptOnScreen")}`);
        break;
      }
      done++;
      qc.setQueryData<EquipmentType[]>(["equipment-types"], (old) => old?.map((x) => (x.code === e.code ? { ...x, ...row } : x)));
      setEdits((m) => { const n = { ...m }; if (n[e.code] === sent) delete n[e.code]; return n; });
    }
    if (done === changed.length) toast(t("saved"), "ok");
    await inv("equipment-types"); setBusy(false);
  }
  async function remove(e: EquipmentType) {
    try {
      // deleting a type also deletes the quantities registered for it: say how many, from the database and not from memory
      const { count, error } = await supabase.from("store_items").select("*", { count: "exact", head: true }).eq("type_code", e.code).gt("qty", 0);
      if (error || count == null) throw error ?? new Error("Failed to fetch");
      if (!(await ask(`${t("deleteConfirm")} ${lang === "ar" ? e.name_ar : e.name_en}؟${count ? ` ${t("typeQtyLost")} ${nf(count)}` : ""}`, true))) return;
      await rpc("admin_delete_equipment_type", { p_code: e.code }); await inv("equipment-types", "store-items"); toast(t("deleted"), "ok"); } catch (err) { toastErr(err); }
  }

  return (
    <section className="card glass" style={{ marginTop: 16 }}>
      <h3 className="ttl">{t("eqTypes")}<small><button className="btn pri" disabled={!types.data} onClick={() => setAdding(true)}><Icon name="plus" size={16} />{t("addEqType")}</button></small></h3>
      <p className="muted" style={{ marginTop: -6 }}>{t("eqTypesHint")}</p>
      <Loaded of={[types]}>{() => <>
      <div style={{ display: "grid", gap: 10 }} data-testid="eq-types">
        {!eq.length && <Empty />}
        {eq.map((e) => (
          <div key={e.code} className="eqtype-row">
            <span className="eqicon-badge" style={{ background: "var(--hero)" }}><EqIcon code={e.code} icon={e.icon} size={22} /></span>
            <Field label={t("nameAr")} error={e.name_ar.trim() ? undefined : t("required")}><input className="input" value={e.name_ar} maxLength={80} onChange={(x) => upd(e.code, { name_ar: x.target.value })} /></Field>
            <Field label={t("nameEn")} error={e.name_en.trim() ? undefined : t("required")}><input className="input" dir="ltr" value={e.name_en} maxLength={80} onChange={(x) => upd(e.code, { name_en: x.target.value })} /></Field>
            <div className="eqtype-meta">
              <span className={`pill ${e.kind === "builtin" ? "p-none" : "p-info"}`}>{t(e.kind === "builtin" ? "builtin" : "custom")} · {e.kind === "check" ? t("kindCheck") : e.kind === "count" ? t("kindCount") : e.code}</span>
              {e.kind !== "builtin" && (
                <select className="input" style={{ minHeight: 36, width: "auto" }} value={e.issue_priority} onChange={(x) => upd(e.code, { issue_priority: x.target.value as EquipmentType["issue_priority"] })} aria-label={t("defaultPriority")}>
                  {(["critical", "high", "medium", "low"] as const).map((p) => <option key={p} value={p}>{t(`pr_${p}`)}</option>)}
                </select>
              )}
              {e.kind !== "builtin" && (
                <select className="input" style={{ minHeight: 36, width: "auto" }} value={e.icon ?? "box"} onChange={(x) => upd(e.code, { icon: x.target.value })} aria-label={t("icon")}>
                  {ICON_KEYS.map((k) => <option key={k} value={k}>{t(`icon_${k}` as TKey)}</option>)}
                </select>
              )}
              <label className="check" style={{ minHeight: 36 }}><input type="checkbox" checked={e.active} onChange={(x) => upd(e.code, { active: x.target.checked })} />{t("active")}</label>
              {e.kind !== "builtin" && <button className="btn danger" onClick={() => remove(e)}>{t("delete")}</button>}
            </div>
          </div>
        ))}
      </div>
      {problem && <div className="banner bad" role="alert" style={{ marginTop: 12 }} data-testid="types-problem">{problem}</div>}
      <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 12 }}><button className="btn pri" disabled={busy || blank || !changed.length} onClick={saveAll} data-testid="eqtypes-save">{t("save")}</button></div>
      </>}</Loaded>
      {adding && <AddEqType onClose={() => setAdding(false)} nextSort={Math.max(0, ...eq.map((e) => e.sort)) + 1} />}
      {node}
    </section>
  );
}

function AddEqType({ onClose, nextSort }: { onClose: () => void; nextSort: number }) {
  const { t } = useI18n(); const inv = useInvalidate(); const toast = useToast(); const toastErr = useErrorToast();
  const [f, setF] = useState({ code: "", name_ar: "", name_en: "", kind: "count" as "count" | "check", icon: "light", issue_priority: "medium" as EquipmentType["issue_priority"] });
  const [busy, setBusy] = useState(false);
  const okCode = /^[a-z][a-z0-9_]{1,30}$/.test(f.code);
  async function save() {
    setBusy(true);
    const { error } = await supabase.from("equipment_types").insert({ ...f, name_ar: f.name_ar.trim(), name_en: f.name_en.trim(), has_quantity: f.kind === "count", active: true, sort: nextSort });
    setBusy(false);
    if (error) return toastErr(error);
    await inv("equipment-types"); toast(t("saved"), "ok"); onClose();
  }
  return (
    <Modal title={t("addEqType")} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>{t("cancel")}</button><button className="btn pri" disabled={busy || !okCode || !f.name_ar.trim() || !f.name_en.trim()} onClick={save}>{t("save")}</button></>}>
      <div style={{ display: "grid", gap: 12 }}>
        <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
          <span className="eqicon-badge" style={{ background: "var(--hero)", width: 56, height: 56 }}><EqIcon code={f.code || "box"} icon={f.icon} size={28} /></span>
          <div className="segpills" style={{ flex: 1 }}>
            {ICON_KEYS.map((k) => <button key={k} type="button" aria-pressed={f.icon === k} onClick={() => setF({ ...f, icon: k })} aria-label={t(`icon_${k}` as TKey)} title={t(`icon_${k}` as TKey)}><EqIcon code={k} size={20} /></button>)}
          </div>
        </div>
        <Field label={t("nameAr")}><input className="input" maxLength={80} value={f.name_ar} onChange={(e) => setF({ ...f, name_ar: e.target.value })} /></Field>
        <Field label={t("nameEn")}><input className="input" dir="ltr" maxLength={80} value={f.name_en} onChange={(e) => setF({ ...f, name_en: e.target.value, code: f.code || "" })} /></Field>
        <Field label={t("codeLatin")} hint="emergency_light"><input className="input" dir="ltr" maxLength={31} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "") })} /></Field>
        <div className="q" style={{ margin: 0 }}>{t("kind")}</div>
        <div className="chips">
          <button type="button" className="chip" aria-pressed={f.kind === "count"} onClick={() => setF({ ...f, kind: "count" })}>{t("kindCount")}</button>
          <button type="button" className="chip" aria-pressed={f.kind === "check"} onClick={() => setF({ ...f, kind: "check" })}>{t("kindCheck")}</button>
        </div>
        <Field label={t("defaultPriority")}>
          <select className="input" value={f.issue_priority} onChange={(e) => setF({ ...f, issue_priority: e.target.value as EquipmentType["issue_priority"] })}>
            {(["critical", "high", "medium", "low"] as const).map((p) => <option key={p} value={p}>{t(`pr_${p}`)}</option>)}
          </select>
        </Field>
        <p className="code" style={{ margin: 0 }}>{t("assignHint")}</p>
      </div>
    </Modal>
  );
}

const AUDIT_KEYS = ["audit_review_mode", "audit_allow_drafts", "audit_self_review", "audit_max_photos"] as const;
/* Audits: review policy, drafts, segregation of duties, photo limit. Validated again by the database; changes are audit-logged. */
export function AuditSettingsCard() {
  const { t } = useI18n(); const settings = useSettings(); const inv = useInvalidate(); const toast = useToast(); const toastErr = useErrorToast();
  const reset = useResetSettings(); const { ask, node } = useConfirm();
  const { f, set, changed, save: saveDraft, clear } = useSettingsDraft(AUDIT_KEYS); const [busy, setBusy] = useState(false);
  const mode = String(f.audit_review_mode ?? "template"); const badPhotos = !inRange(f.audit_max_photos ?? 4, 1, 10);
  async function save() {
    setBusy(true);
    try { await saveDraft((k, v) => (k === "audit_max_photos" ? Number(v) : v)); await inv("settings"); toast(t("saved"), "ok"); } catch (e) { toastErr(e); }
    setBusy(false);
  }
  async function restore() {
    if (!(await ask(`${t("resetSectionAsk")} ${t("auditSettings")}`, true))) return;
    try { await reset.mutateAsync([...AUDIT_KEYS]); clear(); toast(t("saved"), "ok"); } catch (e) { toastErr(e); }
  }
  return (
    <section className="card glass" style={{ marginTop: 16 }} data-testid="audit-settings">
      <h3 className="ttl">{t("auditSettings")}</h3>
      <Loaded of={[settings]}>{() => <>
      <div className="q">{t("reviewMode")}</div>
      <div className="chips" role="radiogroup" aria-label={t("reviewMode")}>
        {(["template", "always", "never"] as const).map((v) => (
          <button key={v} type="button" role="radio" aria-checked={mode === v} aria-pressed={mode === v} className="chip c-ok" onClick={() => set("audit_review_mode", v)}>{t(`rm_${v}`)}</button>
        ))}
      </div>
      <p className="code" style={{ margin: "6px 0 10px" }}>{t("rmHint")}</p>
      <label className="check"><input type="checkbox" checked={f.audit_allow_drafts !== false} onChange={(e) => set("audit_allow_drafts", e.target.checked)} />{t("allowDrafts")}</label>
      <label className="check"><input type="checkbox" checked={f.audit_self_review === true} onChange={(e) => set("audit_self_review", e.target.checked)} />{t("selfReview")}</label>
      <div className="grid g2" style={{ marginTop: 8 }}>
        <Field label={t("maxPhotos")} hint={t("st_photosLimit")} error={badPhotos ? t("st_outOfRange") : undefined}><input className="input num" type="number" min={1} max={10} value={String(f.audit_max_photos ?? 4)} onChange={(e) => set("audit_max_photos", e.target.value)} aria-invalid={badPhotos} /></Field>
      </div>
      <p className="code" style={{ margin: "6px 0 10px" }}>{t("settingsLogged")}</p>
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, flexWrap: "wrap" }}>
        <button className="btn" disabled={busy || reset.isPending} onClick={restore}>{t("resetDefaults")}</button>
        <button className="btn pri" disabled={busy || badPhotos || !changed.length} onClick={save} data-testid="audit-settings-save">{t("save")}</button>
      </div>
      </>}</Loaded>
      {node}
    </section>
  );
}
