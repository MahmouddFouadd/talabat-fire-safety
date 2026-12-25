import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Shell } from "../../components/Shell";
import { Empty, ErrorBox, Field, Loaded, Loading, Modal, useErrorToast, useToast } from "../../components/ui";
import { Icon } from "../../components/icons";
import { useI18n, type TKey } from "../../lib/i18n";
import { useStaff, useStores, useZones } from "../../lib/api";
import { useDepartments } from "../../lib/filters";
import { useTeams } from "../../lib/teams";
import { useCatalog } from "../../lib/catalog";
import { useAssets } from "../../lib/maint";
import {
  BUILTIN_PERMS, accessCheck, useAccessHistory, useAccessMutations, useAccessPreview, useAccessRoles, usePermissions, useRolePermissions, useRoleScopes,
  useStaffOverrides, useStaffRoles, type AccessCheck, type AccessRole, type Effect, type Permission, type Scope,
} from "../../lib/access";

/** Turning on a permission also turns on what it needs to be usable (the database checks each one separately). */
export const NEEDS: Record<string, string[]> = {
  "equipment.history": ["equipment.view"], "equipment.register": ["equipment.view"], "equipment.edit": ["equipment.view"], "equipment.activate": ["equipment.view"],
  "faults.view": ["equipment.view"], "faults.report": ["equipment.view", "faults.view", "photos.upload"], "faults.receive": ["faults.view"],
  "faults.assign": ["faults.view"], "faults.update": ["faults.view"], "faults.repair": ["faults.view", "faults.update", "photos.upload"],
  "faults.close": ["faults.view"], "faults.reopen": ["faults.view"], "maintenance.perform": ["equipment.view", "maintenance.view", "photos.upload"],
  "maintenance.view": ["equipment.view"], "audits.perform": ["equipment.view", "audits.view", "photos.upload"], "audits.approve": ["audits.view"],
  "photos.upload": ["photos.view"], "photos.view": ["equipment.view"],
  "labels.print": ["equipment.view"],   // the label screen starts with choosing a visible branch
  "reports.performance": ["team.view"],
};
type PermMap = Record<string, Effect>;
const withNeeds = (m: PermMap, code: string): PermMap => {
  const out = { ...m, [code]: "allow" as Effect };
  for (const n of NEEDS[code] ?? []) if (!out[n]) Object.assign(out, withNeeds(out, n));
  return out;
};

/** The role's name for the screen: built-in roles are named by the app, the same words as in the users list. */
const useRoleName = () => {
  const { t, lang } = useI18n();
  return (r: { name_ar: string; name_en: string; system_role?: string | null }) => (r.system_role ? t(`role_${r.system_role}` as TKey) : lang === "ar" ? r.name_ar : r.name_en);
};

/** Settings → Users & access: roles (permissions + scope), what each user gets, and the history of every change. */
export default function Access() {
  const { t } = useI18n();
  const [sp, setSp] = useSearchParams();
  const tab = (sp.get("tab") ?? "roles") as "roles" | "users" | "history";
  return (
    <Shell title={t("ac_title")}>
      <p className="muted" style={{ marginTop: 0 }}>{t("ac_hint")}</p>
      <div className="segpills tabs" role="tablist" style={{ marginBottom: 12 }}>
        <button role="tab" aria-selected={tab === "roles"} aria-pressed={tab === "roles"} onClick={() => setSp({})} data-testid="tab-roles"><Icon name="staff" size={18} />{t("ac_roles")}</button>
        <button role="tab" aria-selected={tab === "users"} aria-pressed={tab === "users"} onClick={() => setSp({ tab: "users" })} data-testid="tab-users"><Icon name="staff" size={18} />{t("ac_users")}</button>
        <button role="tab" aria-selected={tab === "history"} aria-pressed={tab === "history"} onClick={() => setSp({ tab: "history" })} data-testid="tab-history"><Icon name="history" size={18} />{t("ac_history")}</button>
      </div>
      {tab === "roles" ? <Roles /> : tab === "users" ? <Users staffId={sp.get("staff")} onPick={(id) => setSp({ tab: "users", staff: id })} /> : <History />}
    </Shell>
  );
}

// ── roles ──────────────────────────────────────────────────────────────
function Roles() {
  const { t, lang, nf } = useI18n();
  const roles = useAccessRoles(); const rp = useRolePermissions(); const sr = useStaffRoles(); const staff = useStaff(); const perms = usePermissions(); const roleName = useRoleName();
  const [edit, setEdit] = useState<AccessRole | "new" | { copy: AccessRole } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const ready = rp.isSuccess;
  // a list that failed is an error with a retry, never "no permissions" or "0 members"
  const lists = [roles, perms, rp, sr, staff];
  if (!roles.data || !perms.data || lists.some((x) => x.data === undefined && (x.error || x.fetchStatus === "paused"))) return <Loaded of={lists}>{() => null}</Loaded>;
  const membersReady = sr.isSuccess && staff.isSuccess;
  const nm = (r: { name_ar: string; name_en: string }) => (lang === "ar" ? r.name_ar : r.name_en);
  const members = (r: AccessRole) => (staff.data ?? []).filter((s) => r.system_role ? s.role === r.system_role : (sr.data ?? []).some((x) => x.role_id === r.id && x.staff_id === s.id));
  const permName = new Map((perms.data ?? []).map((p) => [p.code, nm(p)]));
  return (
    <div style={{ display: "grid", gap: 10 }} data-testid="roles">
      <div><button className="btn pri" onClick={() => setEdit("new")} data-testid="role-new"><Icon name="plus" size={16} />{t("ac_newRole")}</button></div>
      {(roles.data ?? []).map((r) => {
        const m = members(r); const list = (rp.data ?? []).filter((x) => x.role_id === r.id);
        return (
          <article key={r.id} className="card glass" style={{ padding: 14, display: "grid", gap: 6 }} data-testid={`role-${r.code}`}>
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <b>{roleName(r)}</b>
              <span className="code">{r.code}</span>
              {r.system_role ? <span className="pill p-info">{t("ac_builtin")}</span> : <span className={`pill ${r.active ? "p-ok" : "p-warn"}`}>{t(r.active ? "active" : "inactive")}</span>}
              <span className="code" style={{ marginInlineStart: "auto" }}>{membersReady ? nf(m.length) : "…"} {t("ac_members")}</span>
            </div>
            {r.description && <div className="muted">{r.description}</div>}
            {r.system_role ? <div className="code">{t("ac_builtinHint")}</div> : (
              <div className="chips">
                {!ready ? <span className="muted">{t("loading")}</span> : list.length === 0 ? <span className="muted">{t("ac_noPermsRole")}</span> : list.map((x) => (
                  <span key={x.permission} className={`pill ${x.effect === "deny" ? "p-bad" : "p-ok"}`}>{x.effect === "deny" ? "✕ " : ""}{permName.get(x.permission) ?? x.permission}</span>
                ))}
              </div>
            )}
            <div className="chips">
              {!r.system_role && <button className="chip" disabled={!ready} onClick={() => setEdit(r)} data-testid={`role-edit-${r.code}`}><Icon name="settings" size={14} />{t("edit")}</button>}
              {(!r.system_role || !!BUILTIN_PERMS[r.system_role]?.length) && <button className="chip" disabled={!ready} onClick={() => setEdit({ copy: r })} data-testid={`role-copy-${r.code}`}>{t("ac_duplicate")}</button>}
              <button className="chip" aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)} data-testid={`role-members-${r.code}`}>{t("ac_members")}</button>
            </div>
            {open === r.id && (
              !membersReady ? <Loading /> : !m.length ? <Empty text={t("ac_noMembers")} /> : (
                <div className="rowlist" data-testid="role-member-list">
                  {m.map((s) => <Link key={s.id} className="rowitem" to={`/admin/access?tab=users&staff=${s.id}`}><span>{s.full_name}</span>
                    <span className="code">{t(`role_${s.role}` as TKey)}{s.active ? "" : ` · ${t("inactive")}`}</span></Link>)}
                </div>
              )
            )}
          </article>
        );
      })}
      {edit && <RoleEditor role={edit === "new" ? null : "copy" in edit ? edit.copy : edit} copy={edit !== "new" && "copy" in edit} onClose={() => setEdit(null)} />}
    </div>
  );
}

/** The form starts from the role's saved permissions and scope, so it opens only after both have loaded: an empty
    "still loading" state must never become the role's new permissions on save. */
function RoleEditor({ role, copy, onClose }: { role: AccessRole | null; copy: boolean; onClose: () => void }) {
  const { t } = useI18n(); const roleName = useRoleName();
  const rp = useRolePermissions(); const rs = useRoleScopes(); const cat = usePermissions();
  const title = role && !copy && !role.system_role ? `${t("edit")} — ${roleName(role)}` : t("ac_newRole");
  if (!rp.isSuccess || !rs.isSuccess) return (
    <Modal wide title={title} onClose={onClose}>
      {rp.error || rs.error ? <ErrorBox error={rp.error ?? rs.error} onRetry={() => { rp.refetch(); rs.refetch(); }} /> : <div data-testid="role-loading"><Loading /></div>}
    </Modal>
  );
  const mine = (x: { role_id: string }) => !!role && !role.system_role && x.role_id === role.id;
  return <RoleForm role={role} copy={copy} onClose={onClose}
    // a built-in role's permissions are fixed in the system, not rows of role_permissions: a copy starts from that list
    initialPerms={copy && role?.system_role
      ? Object.fromEntries((BUILTIN_PERMS[role.system_role] ?? []).filter((c) => cat.data?.find((p) => p.code === c)?.grantable !== false).map((c) => [c, "allow" as Effect]))
      : Object.fromEntries(rp.data.filter(mine).map((x) => [x.permission, x.effect]))}
    initialScopes={rs.data.filter(mine).map(({ kind, value, effect }) => ({ kind, value, effect }))} />;
}

function RoleForm({ role, copy, onClose, initialPerms, initialScopes }: { role: AccessRole | null; copy: boolean; onClose: () => void; initialPerms: PermMap; initialScopes: Scope[] }) {
  const { t } = useI18n(); const roleName = useRoleName();
  const { saveRole } = useAccessMutations();
  const toast = useToast(); const err = useErrorToast();
  const editing = !!role && !copy && !role.system_role;
  const [code, setCode] = useState(editing ? role!.code : copy ? `${role!.code.replace(/_copy\d*$/, "")}_copy`.slice(0, 40) : "");
  const [nameAr, setNameAr] = useState(role ? (copy ? `${role.name_ar} (نسخة)` : role.name_ar) : "");
  const [nameEn, setNameEn] = useState(role ? (copy ? `${role.name_en} (copy)` : role.name_en) : "");
  const [desc, setDesc] = useState(role?.description ?? "");
  const [active, setActive] = useState(editing ? role!.active : true);
  const [perms, setPerms] = useState<PermMap>(initialPerms);
  const [scopes, setScopes] = useState<Scope[]>(initialScopes);
  const [reason, setReason] = useState("");
  // what this form was opened with: the database refuses the save when somebody else changed the role since
  const [base] = useState(() => ({ updated_at: role?.updated_at ?? "", permissions: Object.entries(initialPerms).map(([c, effect]) => ({ code: c, effect })), scopes: initialScopes }));
  const codeOk = /^[a-z][a-z0-9_]{1,39}$/.test(code);
  const save = async () => {
    try {
      await saveRole.mutateAsync({ id: editing ? role!.id : undefined, code, name_ar: nameAr.trim(), name_en: nameEn.trim(), description: desc.trim(), active,
        permissions: Object.entries(perms).map(([c, effect]) => ({ code: c, effect })), scopes, reason: reason.trim(), base: editing ? base : undefined });
      toast(t("saved"), "ok"); onClose();
    } catch (e) { err(e); }
  };
  return (
    <Modal wide title={editing ? `${t("edit")} — ${roleName(role!)}` : t("ac_newRole")} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>{t("cancel")}</button>
        <button className="btn pri" disabled={saveRole.isPending || !codeOk || !nameAr.trim() || !nameEn.trim() || reason.trim().length < 3} onClick={save} data-testid="role-save">{t("save")}</button></>}>
      <div style={{ display: "grid", gap: 12 }}>
        <div className="grid g2">
          <Field label={t("ac_nameAr")}><input className="input" maxLength={80} value={nameAr} onChange={(e) => setNameAr(e.target.value)} data-testid="role-name-ar" /></Field>
          <Field label={t("ac_nameEn")}><input className="input" dir="ltr" maxLength={80} value={nameEn} onChange={(e) => setNameEn(e.target.value)} data-testid="role-name-en" /></Field>
          <Field label={t("ac_code")} hint={t("ac_codeHint")} error={code && !codeOk ? t("ac_codeHint") : undefined}>
            <input className="input" dir="ltr" maxLength={40} value={code} disabled={editing} onChange={(e) => setCode(e.target.value.toLowerCase())} data-testid="role-code" />
          </Field>
          <Field label={t("status")}>
            <label className="check"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} data-testid="role-active" /> {t("active")}</label>
          </Field>
        </div>
        <Field label={t("ac_description")} hint={t("optional")}><textarea className="input" maxLength={500} value={desc} onChange={(e) => setDesc(e.target.value)} /></Field>
        {copy && role?.system_role && <div className="banner info" data-testid="role-copy-hint">{t("ac_copyHint")}</div>}
        <h3 style={{ margin: 0 }}>{t("ac_permissions")}</h3>
        <PermMatrix value={perms} onChange={setPerms} />
        <h3 style={{ margin: 0 }}>{t("ac_scope")}</h3>
        <p className="code" style={{ margin: 0 }}>{t("ac_scopeHint")}</p>
        <ScopeEditor value={scopes} onChange={setScopes} modes testId="role-scope" />
        <Field label={t("ac_reason")} hint={t("required")}><input className="input" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="role-reason" /></Field>
      </div>
    </Modal>
  );
}

/** One row per permission: — / allow / deny. Permissions not open yet are shown, disabled. */
function PermMatrix({ value, onChange, testId = "perm", notes, onNotes }: { value: PermMap; onChange: (m: PermMap) => void; testId?: string; notes?: Record<string, string>; onNotes?: (n: Record<string, string>) => void }) {
  const { t, lang } = useI18n(); const perms = usePermissions();
  const groups = useMemo(() => {
    const m = new Map<string, Permission[]>();
    for (const p of perms.data ?? []) m.set(p.category, [...(m.get(p.category) ?? []), p]);
    return [...m];
  }, [perms.data]);
  const set = (code: string, e: Effect | null) => {
    if (e === "allow") return onChange(withNeeds(value, code));
    const next = { ...value }; if (e) next[code] = e; else delete next[code]; onChange(next);
  };
  if (!perms.data) return <Loaded of={[perms]}>{() => null}</Loaded>;
  return (
    <div style={{ display: "grid", gap: 10 }} data-testid={`${testId}-matrix`}>
      {groups.map(([cat, list]) => (
        <section key={cat} className="card" style={{ padding: 10 }}>
          <div className="q" style={{ margin: "0 0 6px" }}>{t(`ac_cat_${cat}` as TKey)}</div>
          {list.map((p) => (
            <div key={p.code} className="rowitem" style={{ gap: 8, flexWrap: "wrap" }}>
              <span style={{ minWidth: 0, flex: 1 }}>{lang === "ar" ? p.name_ar : p.name_en}
                {p.sensitive && <span className="pill p-warn" style={{ marginInlineStart: 6 }}>{t("ac_sensitive")}</span>}
                {!p.grantable && <span className="pill" style={{ marginInlineStart: 6 }}>{t("ac_soon")}</span>}
                <br /><span className="code">{p.code}</span></span>
              <div className="seg" role="group" aria-label={p.code}>
                {([null, "allow", "deny"] as const).map((e) => (
                  <button key={e ?? "none"} type="button" disabled={!p.grantable} aria-pressed={(value[p.code] ?? null) === e}
                    onClick={() => set(p.code, e)} data-testid={`${testId}-${p.code}-${e ?? "none"}`}>{e === null ? "—" : t(e === "allow" ? "ac_allow" : "ac_deny")}</button>
                ))}
              </div>
              {onNotes && value[p.code] && <input className="input perm-note" maxLength={300} placeholder={`${t("ac_note")} (${t("optional")})`} aria-label={`${t("ac_note")}: ${lang === "ar" ? p.name_ar : p.name_en}`}
                value={notes?.[p.code] ?? ""} onChange={(e) => onNotes({ ...notes, [p.code]: e.target.value })} data-testid={`${testId}-${p.code}-note`} />}
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

/** Departments, places (zones / branches), equipment types and work modes, each ALLOW or DENY ("All" is a value of its own).
    A chip cycles: — → allow → deny → —. Anything saved that has no chip here (an inactive department or zone, a type of
    another department, a single unit) is listed below it, so no saved rule is hidden. */
function ScopeEditor({ value, onChange, modes, testId }: { value: Scope[]; onChange: (s: Scope[]) => void; modes?: boolean; testId: string }) {
  const { t, lang } = useI18n(); const depts = useDepartments(); const zones = useZones(); const stores = useStores(); const cat = useCatalog(); const units = useAssets(null);
  const teams = useTeams();
  const effectOf = (kind: Scope["kind"], v: string) => value.find((s) => s.kind === kind && s.value === v)?.effect ?? null;
  const set = (kind: Scope["kind"], v: string, effect: Effect | null) =>
    onChange([...value.filter((s) => !(s.kind === kind && s.value === v)), ...(effect ? [{ kind, value: v, effect }] : [])]);
  const cycle = (kind: Scope["kind"], v: string, denyable: boolean) => {
    const e = effectOf(kind, v);
    set(kind, v, e === null ? "allow" : e === "allow" && denyable ? "deny" : null);
  };
  const chosenDepts = value.filter((s) => s.kind === "dept" && s.effect === "allow").map((s) => s.value);
  const nm = (x: { name_ar: string; name_en: string }) => (lang === "ar" ? x.name_ar : x.name_en);
  const deptList = (depts.data ?? []).filter((d) => d.active && d.source !== "fire");
  const zoneList = (zones.data ?? []).filter((z) => z.active);
  const types = (cat.data ?? []).filter((n) => n.active && (chosenDepts.includes("*") || chosenDepts.includes(n.department) || value.some((s) => s.kind === "type" && s.value === n.code)));
  const shown = new Set<string>([
    "dept|*", ...deptList.map((d) => `dept|${d.code}`), "zone|*", ...zoneList.map((z) => `zone|${z.id}`),
    ...types.map((n) => `type|${n.code}`), ...value.filter((s) => s.kind === "store" || s.kind === "asset").map((s) => `${s.kind}|${s.value}`),
    ...(modes ? ["mode|assigned_only", "mode|own_only"] : []),
    ...((teams.data ?? []).length ? ["team|*", ...(teams.data ?? []).filter((x) => x.active).map((x) => `team|${x.id}`)] : []),
  ]);
  const hidden = value.filter((s) => !shown.has(`${s.kind}|${s.value}`));
  const chip = (kind: Scope["kind"], v: string, label: string, denyable = true) => {
    const e = effectOf(kind, v);
    return (
      <button key={`${kind}-${v}`} type="button" className={`chip ${e === "deny" ? "c-bad" : e === "allow" ? "c-ok" : ""}`} aria-pressed={e !== null} data-state={e ?? "none"}
        title={e === "deny" ? t("ac_deny") : e === "allow" ? t("ac_allow") : undefined}
        onClick={() => cycle(kind, v, denyable)} data-testid={`${testId}-${kind}-${v}`}>{e === "deny" ? "✕ " : ""}{label}</button>
    );
  };
  const label = (s: Scope) => {
    if (s.kind === "dept") { const d = (depts.data ?? []).find((x) => x.code === s.value); return d ? nm(d) : s.value; }
    if (s.kind === "zone") { const z = (zones.data ?? []).find((x) => x.id === s.value); return z ? nm(z) : s.value; }
    if (s.kind === "type") { const n = (cat.data ?? []).find((x) => x.code === s.value); return n ? `${nm(n)} (${n.code})` : s.value; }
    if (s.kind === "mode") return t(`ac_mode_${s.value}` as TKey);
    if (s.kind === "team") { const x = (teams.data ?? []).find((y) => y.id === s.value); return s.value === "*" ? t("tm_anyTeam") : x ? x.name : s.value.slice(0, 8); }
    return s.value;
  };
  return (
    <div style={{ display: "grid", gap: 8 }} data-testid={testId}>
      <p className="code" style={{ margin: 0 }}>{t("ac_chipHint")}</p>
      <Field label={t("departments")}><div className="chips">{chip("dept", "*", t("allDepts"))}{deptList.map((d) => chip("dept", d.code, nm(d)))}</div></Field>
      <Field label={t("zones")}><div className="chips">{chip("zone", "*", t("ac_allZones"))}{zoneList.map((z) => chip("zone", z.id, nm(z)))}</div></Field>
      {(teams.data ?? []).length > 0 && (
        <Field label={t("tm_teams")} hint={t("tm_scopeHint")}>
          <div className="chips">{chip("team", "*", t("tm_anyTeam"))}{(teams.data ?? []).filter((x) => x.active).map((x) => chip("team", x.id, `${x.name} · ${(depts.data ?? []).find((d) => d.code === x.department)?.[lang === "ar" ? "name_ar" : "name_en"] ?? x.department}`))}</div>
        </Field>
      )}
      <Field label={t("ac_branches")} hint={t("ac_branchesHint")}>
        <div className="chips">
          {value.filter((s) => s.kind === "store").map((s) => chip("store", s.value, s.value))}
          <select className="input" style={{ maxWidth: 220 }} value="" onChange={(e) => { const [v, eff] = e.target.value.split("|"); if (v) set("store", v, eff as Effect); }} data-testid={`${testId}-store-add`}>
            <option value="">{t("ac_addBranch")}</option>
            {(stores.data ?? []).filter((s) => s.active && !value.some((x) => x.kind === "store" && x.value === s.store_code)).map((s) => (
              <optgroup key={s.store_code} label={`${s.store_code} · ${s.name}`}>
                <option value={`${s.store_code}|allow`}>{t("ac_include")} {s.store_code}</option>
                <option value={`${s.store_code}|deny`}>{t("ac_exclude")} {s.store_code}</option>
              </optgroup>
            ))}
          </select>
        </div>
      </Field>
      <Field label={t("ac_units")} hint={t("ac_unitsHint")}>
        <div className="chips">
          {value.filter((s) => s.kind === "asset").map((s) => {
            const u = (units.data ?? []).find((x) => x.id === s.value);
            return chip("asset", s.value, u ? `${u.store_code} · ${u.label}` : s.value.slice(0, 8));
          })}
          <select className="input" style={{ maxWidth: 260 }} value="" onChange={(e) => { const [v, eff] = e.target.value.split("|"); if (v) set("asset", v, eff as Effect); }} data-testid={`${testId}-asset-add`}>
            <option value="">{t("ac_addUnit")}</option>
            {[...new Set((units.data ?? []).map((u) => u.store_code))].sort().map((sc) => (
              <optgroup key={sc} label={sc}>
                {(units.data ?? []).filter((u) => u.store_code === sc && u.active && !value.some((x) => x.kind === "asset" && x.value === u.id)).flatMap((u) => [
                  <option key={`${u.id}a`} value={`${u.id}|allow`}>{t("ac_include")} {u.label}</option>,
                  <option key={`${u.id}d`} value={`${u.id}|deny`}>{t("ac_exclude")} {u.label}</option>,
                ])}
              </optgroup>
            ))}
          </select>
        </div>
      </Field>
      {types.length > 0 && <Field label={t("ac_types")} hint={t("ac_typesHint")}><div className="chips">{types.map((n) => chip("type", n.code, `${nm(n)} (${n.code})`))}</div></Field>}
      {modes && <Field label={t("ac_modes")}><div className="chips">{chip("mode", "assigned_only", t("ac_mode_assigned_only"), false)}{chip("mode", "own_only", t("ac_mode_own_only"), false)}</div></Field>}
      {hidden.length > 0 && (
        <Field label={t("ac_otherRules")} hint={t("ac_otherRulesHint")}>
          <div className="chips" data-testid={`${testId}-other`}>
            {hidden.map((s) => (
              <span key={`${s.kind}-${s.value}`} className={`pill ${s.effect === "deny" ? "p-bad" : "p-ok"}`} data-testid={`${testId}-other-${s.kind}-${s.value}`}>
                {s.effect === "deny" ? `✕ ${t("ac_deny")}` : t("ac_allow")} · {t(`ac_k_${s.kind}` as TKey)}: {label(s)}
                <button type="button" className="chip" style={{ marginInlineStart: 6 }} aria-label={t("remove")} onClick={() => set(s.kind, s.value, null)}>×</button>
              </span>
            ))}
          </div>
        </Field>
      )}
    </div>
  );
}

// ── users ──────────────────────────────────────────────────────────────
function Users({ staffId, onPick }: { staffId: string | null; onPick: (id: string) => void }) {
  const { t } = useI18n(); const staff = useStaff();
  const [q, setQ] = useState("");
  if (staff.isLoading) return <Loading />;
  if (!staff.data) return <ErrorBox error={staff.error ?? new Error("Failed to fetch")} onRetry={() => staff.refetch()} />;
  const ql = q.trim().toLowerCase();
  // the chosen user stays in the list, so the box never shows "—" while their page is open
  const list = staff.data.filter((s) => s.id === staffId || (s.role !== "admin" && (!ql || [s.full_name, s.legacy_code, s.username].some((v) => (v ?? "").toLowerCase().includes(ql)))));
  const cur = (staff.data ?? []).find((s) => s.id === staffId);
  return (
    <div className="grid" style={{ gap: 12 }}>
      <Field label={t("ac_pickUser")}>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <input className="input" style={{ maxWidth: 240 }} placeholder={t("search")} aria-label={t("search")} value={q} onChange={(e) => setQ(e.target.value)} />
          <select className="input" style={{ maxWidth: 320 }} value={staffId ?? ""} onChange={(e) => e.target.value && onPick(e.target.value)} data-testid="user-pick">
            <option value="">—</option>
            {list.map((s) => <option key={s.id} value={s.id}>{s.full_name} · {t(`role_${s.role}` as TKey)}{s.active ? "" : ` (${t("inactive")})`}</option>)}
          </select>
        </div>
      </Field>
      {cur ? <UserAccess key={cur.id} staffId={cur.id} name={cur.full_name} role={cur.role} /> : <Empty text={t("ac_pickUserHint")} />}
    </div>
  );
}

function UserAccess({ staffId, name, role }: { staffId: string; name: string; role: string }) {
  const { t, lang } = useI18n();
  const roles = useAccessRoles(); const sr = useStaffRoles(); const ov = useStaffOverrides(staffId); const { setStaffAccess } = useAccessMutations();
  const toast = useToast(); const err = useErrorToast();
  const [edit, setEdit] = useState(false);
  if (roles.isLoading || sr.isLoading || ov.isLoading) return <Loading />;
  const e = roles.error ?? sr.error ?? ov.error;
  if (e || !roles.data || !sr.data || !ov.data) return <ErrorBox error={e ?? new Error("Failed to fetch")} onRetry={() => { roles.refetch(); sr.refetch(); ov.refetch(); }} />;
  const custom = (roles.data ?? []).filter((r) => !r.system_role);
  const mine = (sr.data ?? []).filter((x) => x.staff_id === staffId).map((x) => x.role_id);
  return (
    <div style={{ display: "grid", gap: 12 }} data-testid="user-access">
      <section className="card glass" style={{ padding: 14, display: "grid", gap: 6 }}>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <b>{name}</b><span className="pill p-info">{t(`role_${role}` as TKey)}</span>
          {role !== "admin" && <button className="btn" style={{ marginInlineStart: "auto" }} onClick={() => setEdit(true)} data-testid="user-edit"><Icon name="key" size={16} />{t("ac_editAccess")}</button>}
        </div>
        <div className="code">{role === "admin" ? t("ac_adminHint") : role === "custom" ? t("ac_customHint") : t("ac_builtinUserHint")}</div>
        {role !== "admin" && <div className="chips">{mine.length ? mine.map((id) => { const r = custom.find((x) => x.id === id); return r ? <span key={id} className={`pill ${r.active ? "p-ok" : "p-warn"}`}>{lang === "ar" ? r.name_ar : r.name_en}</span> : null; })
          : <span className="muted">{t("ac_noRoles")}</span>}</div>}
      </section>
      <Preview staffId={staffId} />
      <Check staffId={staffId} />
      {edit && <UserEditor staffId={staffId} name={name} roles={custom} mine={mine} overrides={ov.data!} saving={setStaffAccess.isPending} onClose={() => setEdit(false)}
        onSave={async (p) => { try { await setStaffAccess.mutateAsync(p); toast(t("saved"), "ok"); setEdit(false); } catch (x) { err(x); } }} />}
    </div>
  );
}

function UserEditor({ staffId, name, roles, mine, overrides, saving, onClose, onSave }: {
  staffId: string; name: string; roles: AccessRole[]; mine: string[]; saving: boolean; onClose: () => void;
  overrides: { permissions: { permission: string; effect: Effect; note: string | null }[]; scopes: (Scope & { permission: string | null })[] };
  onSave: (p: Parameters<ReturnType<typeof useAccessMutations>["setStaffAccess"]["mutateAsync"]>[0]) => void;
}) {
  const { t, lang } = useI18n(); const perms = usePermissions();
  const [sel, setSel] = useState<string[]>(mine);
  const [pm, setPm] = useState<PermMap>(() => Object.fromEntries(overrides.permissions.map((x) => [x.permission, x.effect])));
  const [notes, setNotes] = useState<Record<string, string>>(() => Object.fromEntries(overrides.permissions.map((x) => [x.permission, x.note ?? ""])));
  // the scope of each individual ALLOW, kept per permission exactly as saved; "same scope for all" only when they are equal
  const [grants, setGrants] = useState<Record<string, Scope[]>>(() => {
    const m: Record<string, Scope[]> = {};
    for (const s of overrides.scopes) if (s.permission) (m[s.permission] ??= []).push({ kind: s.kind, value: s.value, effect: s.effect });
    return m;
  });
  const key = (l: Scope[]) => l.map((s) => `${s.kind}|${s.value}|${s.effect}`).sort().join(",");
  const [shared, setShared] = useState(() => new Set(Object.values(grants).map(key)).size <= 1);
  const [limits, setLimits] = useState<Scope[]>(() => overrides.scopes.filter((s) => !s.permission).map(({ kind, value, effect }) => ({ kind, value, effect })));
  const [reason, setReason] = useState("");
  const [base] = useState(() => ({ roles: mine, permissions: overrides.permissions.map((x) => ({ code: x.permission, effect: x.effect })),
    scopes: overrides.scopes.map(({ kind, value, effect, permission }) => ({ kind, value, effect, permission })) }));   // see RoleForm
  const scoped = new Set((perms.data ?? []).filter((p) => p.scoped).map((p) => p.code));
  const allowed = Object.entries(pm).filter(([c, e]) => e === "allow" && scoped.has(c)).map(([c]) => c);
  const firstScope = grants[allowed.find((c) => grants[c]?.length) ?? ""] ?? [];
  const scopeOf = (c: string) => (shared ? firstScope : grants[c] ?? []);
  const setShared_ = (l: Scope[]) => setGrants(Object.fromEntries(allowed.map((c) => [c, l])));
  const permName = (c: string) => { const p = (perms.data ?? []).find((x) => x.code === c); return p ? (lang === "ar" ? p.name_ar : p.name_en) : c; };
  const save = () => onSave({
    staff_id: staffId, roles: sel, reason: reason.trim(),
    permissions: Object.entries(pm).map(([code, effect]) => ({ code, effect, ...(notes[code]?.trim() ? { note: notes[code].trim() } : {}) })),
    scopes: [...limits.map((s) => ({ ...s, permission: null })), ...allowed.flatMap((c) => scopeOf(c).map((s) => ({ ...s, permission: c })))], base,
  });
  return (
    <Modal wide title={`${t("ac_editAccess")} — ${name}`} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>{t("cancel")}</button>
        <button className="btn pri" disabled={saving || reason.trim().length < 3} onClick={save} data-testid="user-save">{t("save")}</button></>}>
      <div style={{ display: "grid", gap: 12 }}>
        <Field label={t("ac_roles")}>
          <div className="chips">
            {!roles.length ? <span className="muted">{t("ac_noCustomRoles")}</span> : roles.map((r) => (
              <button key={r.id} type="button" className={`chip ${sel.includes(r.id) ? "c-ok" : ""}`} aria-pressed={sel.includes(r.id)}
                onClick={() => setSel(sel.includes(r.id) ? sel.filter((x) => x !== r.id) : [...sel, r.id])} data-testid={`user-role-${r.code}`}>
                {lang === "ar" ? r.name_ar : r.name_en}{r.active ? "" : ` (${t("inactive")})`}</button>
            ))}
          </div>
        </Field>
        <h3 style={{ margin: 0 }}>{t("ac_overrides")}</h3>
        <p className="code" style={{ margin: 0 }}>{t("ac_overridesHint")}</p>
        <PermMatrix value={pm} onChange={setPm} testId="user-perm" notes={notes} onNotes={setNotes} />
        {allowed.length > 0 && <>
          <h3 style={{ margin: 0 }}>{t("ac_grantScope")}</h3>
          <label className="check"><input type="checkbox" checked={shared} onChange={(e) => { if (e.target.checked) setShared_(firstScope); setShared(e.target.checked); }}
            data-testid="user-grant-shared" /> {t("ac_sameScope")}</label>
          {shared ? <ScopeEditor value={firstScope} onChange={setShared_} testId="user-grant" />
            : allowed.map((c) => (
              <section key={c} className="card" style={{ padding: 10 }} data-testid={`user-grant-${c}`}>
                <div className="q" style={{ margin: "0 0 6px" }}>{permName(c)} <span className="code">{c}</span></div>
                <ScopeEditor value={grants[c] ?? []} onChange={(l) => setGrants({ ...grants, [c]: l })} testId={`user-grant-${c}-scope`} />
              </section>
            ))}
        </>}
        <h3 style={{ margin: 0 }}>{t("ac_limits")}</h3>
        <p className="code" style={{ margin: 0 }}>{t("ac_limitsHint")}</p>
        <ScopeEditor value={limits} onChange={setLimits} modes testId="user-limit" />
        <Field label={t("ac_reason")} hint={t("required")}><input className="input" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="user-reason" /></Field>
      </div>
    </Modal>
  );
}

/** Every permission: the result and why (built-in role, which role, the user's ALLOW / DENY). */
function Preview({ staffId }: { staffId: string }) {
  const { t, lang } = useI18n(); const p = useAccessPreview(staffId);
  if (p.isLoading) return <Loading />;
  if (p.error) return <ErrorBox error={p.error} onRetry={() => p.refetch()} />;
  const nm = (x: { name_ar: string; name_en: string }) => (lang === "ar" ? x.name_ar : x.name_en);
  return (
    <section className="card glass" style={{ padding: 14 }}>
      <h3 style={{ marginTop: 0 }}>{t("ac_preview")}</h3>
      {(p.data?.limits ?? []).length > 0 && <div className="banner info">{t("ac_limits")}: {p.data!.limits.map((s) => `${s.effect === "deny" ? "✕ " : ""}${t(`ac_k_${s.kind}` as TKey)} ${s.value}`).join(" · ")}</div>}
      <div className="tw"><table className="t cards" data-testid="access-preview">
        <thead><tr><th>{t("ac_permission")}</th><th>{t("ac_result")}</th><th>{t("ac_why")}</th></tr></thead>
        <tbody>
          {(p.data?.permissions ?? []).map((x) => (
            <tr key={x.code} data-code={x.code} data-effective={x.effective}>
              <td>{nm(x)}<br /><span className="code">{x.code}</span></td>
              <td className="st"><span className={`pill ${x.effective === "allow" ? "p-ok" : x.effective === "deny" ? "p-bad" : ""}`}>{t(`ac_eff_${x.effective}` as TKey)}</span></td>
              <td className="code wide">{[
                x.builtin && t("ac_fromBuiltin"),
                ...x.roles.map((r) => `${r.effect === "deny" ? t("ac_deniedBy") : t("ac_fromRole")} ${nm(r)}${r.active ? "" : ` (${t("inactive")})`}`),
                x.user && `${t(x.user.effect === "deny" ? "ac_userDeny" : "ac_userAllow")}${x.user.note ? ` — ${x.user.note}` : ""}`,
              ].filter(Boolean).join(" · ") || "—"}</td>
            </tr>
          ))}
        </tbody>
      </table></div>
    </section>
  );
}

/** Try one permission on one branch / department, with the reason. */
function Check({ staffId }: { staffId: string }) {
  const { t, lang } = useI18n(); const perms = usePermissions(); const stores = useStores(); const depts = useDepartments(); const err = useErrorToast();
  const [perm, setPerm] = useState("faults.repair"); const [store, setStore] = useState(""); const [dept, setDept] = useState("");
  const [res, setRes] = useState<AccessCheck | null>(null);
  const run = async () => { try { setRes(await accessCheck({ staff: staffId, perm, store: store || null, dept: dept || null })); } catch (e) { err(e); } };
  return (
    <section className="card glass" style={{ padding: 14, display: "grid", gap: 8 }}>
      <h3 style={{ margin: 0 }}>{t("ac_check")}</h3>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <select className="input" style={{ maxWidth: 240 }} value={perm} onChange={(e) => { setPerm(e.target.value); setRes(null); }} data-testid="check-perm">
          {(perms.data ?? []).map((p) => <option key={p.code} value={p.code}>{lang === "ar" ? p.name_ar : p.name_en}</option>)}
        </select>
        <select className="input" style={{ maxWidth: 200 }} value={store} onChange={(e) => { setStore(e.target.value); setRes(null); }} data-testid="check-store">
          <option value="">{t("ac_anyBranch")}</option>{(stores.data ?? []).map((s) => <option key={s.store_code} value={s.store_code}>{s.store_code} · {s.name}</option>)}
        </select>
        <select className="input" style={{ maxWidth: 180 }} value={dept} onChange={(e) => { setDept(e.target.value); setRes(null); }} data-testid="check-dept">
          <option value="">{t("allDepts")}</option>{(depts.data ?? []).filter((d) => d.source !== "fire").map((d) => <option key={d.code} value={d.code}>{lang === "ar" ? d.name_ar : d.name_en}</option>)}
        </select>
        <button className="btn" onClick={run} data-testid="check-run">{t("ac_checkRun")}</button>
      </div>
      {res && <div className={`banner ${res.allowed ? "ok" : res.allowed === false ? "bad" : "info"}`} data-testid="check-result">
        {t(res.allowed ? "ac_yes" : res.allowed === false ? "ac_no" : "ac_depends")} — {t(`ac_r_${res.reason}` as TKey)}{res.role ? `: ${res.reason === "builtin" ? t(`role_${res.role}` as TKey) : (lang === "en" && res.role_en) || res.role}` : ""}</div>}
    </section>
  );
}

// ── history ────────────────────────────────────────────────────────────
function History() {
  const { t, df } = useI18n(); const h = useAccessHistory(null, null);
  if (h.isLoading) return <Loading />;
  if (h.error) return <ErrorBox error={h.error} onRetry={() => h.refetch()} />;
  if (!h.data?.length) return <Empty text={t("ac_noHistory")} />;
  const summary = (d: Record<string, unknown> | null) => Object.entries(d ?? {}).filter(([k]) => !["reason", "id", "created_at", "created_by"].includes(k))
    .map(([k, v]) => `${k}: ${typeof v === "object" && v && "from" in (v as object) ? `${JSON.stringify((v as { from: unknown }).from)} → ${JSON.stringify((v as { to: unknown }).to)}` : JSON.stringify(v)}`).join(" · ");
  return (
    <div className="card glass" style={{ padding: "6px 16px" }}><div className="tw"><table className="t cards" data-testid="access-history">
      <thead><tr><th>{t("ac_when")}</th><th>{t("ac_by")}</th><th>{t("ac_change")}</th><th>{t("ac_reason")}</th></tr></thead>
      <tbody>
        {h.data.map((r) => (
          <tr key={r.id}>
            <td className="code st">{df(r.at, true)}</td><td className="lead">{r.actor}</td>
            <td className="wide"><b>{t(`ac_ent_${r.entity}` as TKey)}</b> · {t(`ac_act_${r.action}` as TKey)}<br /><span className="code" style={{ overflowWrap: "anywhere" }}>{summary(r.detail)}</span></td>
            <td className="wide" data-l={t("ac_reason")}>{String(r.detail?.reason ?? "—")}</td>
          </tr>
        ))}
      </tbody>
    </table></div></div>
  );
}
