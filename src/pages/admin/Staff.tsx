import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Shell } from "../../components/Shell";
import { FilterBox } from "../../components/FilterBar";
import { ActionMenu, Empty, ErrorBox, Field, Loaded, Loading, Modal, useConfirm, useErrorToast, useToast } from "../../components/ui";
import { Icon } from "../../components/icons";
import { adminUsers, rpc, useInvalidate, useSettings, useStaff, useStoreStatus, useStores, useZones } from "../../lib/api";
import { supabase } from "../../lib/supabase";
import { latinDigits, useAuth } from "../../lib/auth";
import { useI18n, type TKey } from "../../lib/i18n";
import { strong } from "../ChangePassword";
import { PinDialog } from "../../components/PinDialog";
import { useQuery } from "@tanstack/react-query";
import { ROLES, type Role, type Staff as StaffT } from "../../lib/types";
import { useZoneTechs } from "../../lib/maint";
import { useDeptInfo } from "../../lib/filters";
import { fill } from "../../lib/fill";
import { fireZonesOf, mainZone, useFireZones } from "../../lib/fireZones";

/** what admin-users could not finish although the main change is saved */
const WARN: Record<string, TKey> = { LOGIN_NOT_BLOCKED: "org_loginNotBlocked", LOGIN_STILL_BLOCKED: "org_loginStillBlocked", SESSIONS_NOT_ENDED: "org_sessionsNotEnded" };
type Notice = { name: string; text: TKey; again: Record<string, unknown> };

/** built-in technicians (refrigeration / AC) work in zones of their department through zone_technicians (one or more zones);
    the department of each built-in role comes from Settings → Departments. Other departments' zone technicians are set on the zone-technicians screen. */
const useColdDisc = () => { const d = useDeptInfo(); return (r: Role) => d.ofRole(r); };

export default function Staff() {
  const { t, nf, lang } = useI18n();
  const staff = useStaff(); const zones = useZones(); const stores = useStoreStatus(); const zt = useZoneTechs(); const fz = useFireZones(); const { staff: me } = useAuth(); const coldDisc = useColdDisc();
  const inv = useInvalidate(); const toast = useToast(); const toastErr = useErrorToast(); const { ask, node } = useConfirm();
  const [sp, setSp] = useSearchParams();
  const q = sp.get("q") ?? ""; const rf = sp.get("role") ?? ""; const af = sp.get("status") ?? "";
  const setParam = (k: string, v: string) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); setSp(n, { replace: true }); };
  const [notice, setNotice] = useState<Notice | null>(null);
  const [edit, setEdit] = useState<StaffT | "new" | null>(null);
  const [login, setLogin] = useState<{ s: StaffT; mode: "create" | "reset" } | null>(null);
  const [pinFor, setPinFor] = useState<StaffT | null>(null);
  const pins = useQuery({ queryKey: ["pin-list"], queryFn: async () => { const { data, error } = await supabase.rpc("admin_pin_list"); if (error) throw error; return new Set((data as string[]) ?? []); } });
  const zoneName = (id: string | null) => { const z = zones.data?.find((x) => x.id === id); return z ? (lang === "ar" ? z.name_ar : z.name_en) : "—"; };

  /** the zones this person works in; undefined while they have not loaded */
  const zonesOf = (s: StaffT): string[] | undefined => s.role === "technician" ? fz.data && fireZonesOf(fz.data, s)
    : coldDisc(s.role) || s.role === "custom" ? zt.data && [...new Set(zt.data.filter((x) => x.staff_id === s.id && (s.role === "custom" || x.discipline === coldDisc(s.role))).map((x) => x.zone_id))] : [];
  const storesOf = (id: string) => stores.data?.filter((x) => x.active && x.assigned_tech_id === id).length;
  /** " …still assigned to N stores" for a confirmation; says so when the numbers did not load */
  function assigned(s: StaffT, text: TKey) {
    const n = storesOf(s.id); const z = zonesOf(s);
    if (n === undefined || z === undefined) return ` ${t("org_countUnknown")}`;
    return n || z.length ? ` ${fill(t(text), { stores: nf(n), zones: nf(z.length) })}` : "";
  }
  /** runs an admin-users action; a part that failed on the sign-in service stays on screen with a retry */
  async function run(name: string, body: Record<string, unknown>) {
    const r = await adminUsers(body) as { warning?: string } | null; const text = WARN[r?.warning ?? ""];
    setNotice(text ? { name, text, again: r?.warning === "SESSIONS_NOT_ENDED" ? { action: "sign_out_everywhere", staff_id: body.staff_id } : body } : null);
    return !text;
  }
  const rows = (staff.data ?? []).filter((s) => (!rf || s.role === rf) && (!af || s.active === (af === "active"))
    && (!q.trim() || `${s.full_name} ${s.username ?? ""} ${s.phone ?? ""} ${s.legacy_code ?? ""}`.toLowerCase().includes(latinDigits(q).trim().toLowerCase())));
  const rest = [zones, stores, zt, fz, pins].filter((x) => x.error && x.data === undefined);

  async function removeUser(s: StaffT) {
    if (!(await ask(fill(t("org_deleteUser"), { name: s.full_name }) + assigned(s, "org_releasedOnDelete"), true))) return;
    try {
      await adminUsers({ action: "delete", staff_id: s.id });   // Edge Function: checks history, last admin, removes login
      await inv("staff", "stores", "store-status", "dashboard", "zone-techs", "fire-zones"); toast(t("deleted"), "ok");
    } catch (e) { toastErr(e); }
  }
  async function signOutEverywhere(s: StaffT) {
    if (!(await ask(fill(t("org_signOutUser"), { name: s.full_name })))) return;
    try { await adminUsers({ action: "sign_out_everywhere", staff_id: s.id }); toast(t("saved"), "ok"); } catch (e) { toastErr(e); }
  }
  async function toggle(s: StaffT) {
    if (!(await ask(fill(t(s.active ? "org_deactivateUser" : "org_activateUser"), { name: s.full_name }) + (s.active ? assigned(s, "org_stillAssigned") : ""), s.active))) return;
    try { const ok = await run(s.full_name, { action: "set_active", staff_id: s.id, active: !s.active }); await inv("staff"); if (ok) toast(t("saved"), "ok"); } catch (e) { toastErr(e); }
  }

  return (
    <Shell title={t("staff")} actions={<button className="btn pri" onClick={() => setEdit("new")}><Icon name="plus" size={16} />{t("addStaff")}</button>}>
      <div className="filters">
        <input className="input" placeholder={t("org_staffSearch")} value={q} onChange={(e) => setParam("q", e.target.value)} aria-label={t("org_staffSearch")} data-testid="staff-q" />
        <FilterBox count={[rf, af].filter(Boolean).length} onClear={() => { const n = new URLSearchParams(sp); n.delete("role"); n.delete("status"); setSp(n, { replace: true }); }} testId="staff-filter">
        <select className="input" value={rf} onChange={(e) => setParam("role", e.target.value)} aria-label={t("role")} data-testid="staff-role-filter">
          <option value="">{t("org_allRoles")}</option>{ROLES.map((r) => <option key={r} value={r}>{t(`role_${r}` as TKey)}</option>)}
        </select>
        <select className="input" value={af} onChange={(e) => setParam("status", e.target.value)} aria-label={t("status")} data-testid="staff-status-filter">
          <option value="">{t("org_allStatuses")}</option><option value="active">{t("active")}</option><option value="inactive">{t("inactive")}</option>
        </select>
        </FilterBox>
      </div>
      {notice && (
        <div className="banner warn" role="alert" data-testid="staff-warning"><span>{fill(t(notice.text), { name: notice.name })}</span>
          <button className="btn" onClick={async () => { try { if (await run(notice.name, notice.again)) toast(t("saved"), "ok"); await inv("staff"); } catch (e) { toastErr(e); } }}>{t("retry")}</button>
          <button className="btn" onClick={() => setNotice(null)}>{t("close")}</button></div>
      )}
      {rest.length > 0 && <ErrorBox error={rest[0].error} onRetry={() => rest.forEach((x) => void x.refetch())} />}
      {staff.isLoading ? <Loading /> : staff.error ? <ErrorBox error={staff.error} onRetry={() => staff.refetch()} /> : !staff.data?.length ? <Empty /> : !rows.length ? <Empty text={t("org_noMatch")} /> : (
        <div className="card glass" style={{ padding: "6px 16px" }}>
          <div className="tw"><table className="t cards fit">
            <thead><tr><th>{t("name")}</th><th>{t("role")}</th><th>{t("zone")}</th><th>{t("stores")}</th><th>{t("login")}</th><th>{t("status")}</th><th /></tr></thead>
            <tbody>{rows.map((s) => (
              <tr key={s.id}>
                <td><b>{s.full_name}</b><div className="code num" dir="ltr" style={{ textAlign: "start" }}>{s.username ?? "—"}{s.legacy_code ? ` · ${s.legacy_code}` : ""}</div></td>
                <td data-l={t("role")}>{t(`role_${s.role}` as TKey)}{s.role === "branch_manager" && s.branch_code ? <span className="code num"> {s.branch_code}</span> : null}</td>
                <td data-l={t("zone")} data-testid="staff-zones">{zonesOf(s)?.map(zoneName).join("، ") || "—"}</td>
                <td className="num" data-l={t("stores")}>{storesOf(s.id) !== undefined && (storesOf(s.id) || s.role === "technician" || s.role === "admin") ? nf(storesOf(s.id)!) : "—"}</td>
                <td data-l={t("login")}>{s.auth_user_id ? <span className="pill p-ok">✓</span> : <span className="pill p-none">{t("noLogin")}</span>} {pins.data?.has(s.id) && <span className="pill p-info">PIN</span>}</td>
                <td className="st"><span className={`pill ${s.active ? "p-ok" : "p-none"}`}>{t(s.active ? "active" : "inactive")}</span></td>
                <td className="row-acts acts"><div className="flow">
                  <button className="btn" onClick={() => setEdit(s)}>{t("edit")}</button>
                  <ActionMenu title={s.full_name} testid={`staff-menu-${s.id}`} actions={[
                    { label: t("activity"), to: `/admin/audit?actor=${s.id}` },
                    s.role !== "admin" && { label: t("ac_permissions"), to: `/admin/access?tab=users&staff=${s.id}`, testid: `staff-access-${s.id}` },
                    { label: t(s.auth_user_id ? "resetPassword" : "createLogin"), onClick: () => setLogin({ s, mode: s.auth_user_id ? "reset" : "create" }) },
                    !!s.auth_user_id && { label: t("pin"), onClick: () => setPinFor(s) },
                    !!s.auth_user_id && { label: t("signOutAll"), onClick: () => signOutEverywhere(s) },
                    s.id !== me?.id && { label: t(s.active ? "deactivate" : "activate"), onClick: () => toggle(s), danger: true },
                    s.id !== me?.id && { label: t("delete"), onClick: () => removeUser(s), danger: true },
                  ]} />
                </div></td>
              </tr>))}</tbody>
          </table></div>
        </div>
      )}
      {edit && <StaffForm s={edit === "new" ? null : edit} onClose={() => setEdit(null)} />}
      {pinFor && <PinDialog staffId={pinFor.id} name={pinFor.full_name} onClose={() => setPinFor(null)} />}
      {login && <LoginForm s={login.s} mode={login.mode} run={run} onClose={() => setLogin(null)} />}
      {node}
    </Shell>
  );
}

function StaffForm({ s, onClose }: { s: StaffT | null; onClose: () => void }) {
    const { t, lang } = useI18n(); const zones = useZones(); const branches = useStores(); const zt = useZoneTechs(); const inv = useInvalidate(); const toast = useToast(); const toastErr = useErrorToast();
    const { nf } = useI18n(); const { staff: me } = useAuth(); const fz = useFireZones(); const stores = useStoreStatus(); const settings = useSettings(); const { ask, node } = useConfirm();
    const zoneName = (id: string | null) => { const z = zones.data?.find((x) => x.id === id); return z ? (lang === "ar" ? z.name_ar : z.name_en) : "—"; };
    const [f, setF] = useState({ full_name: s?.full_name ?? "", role: (s?.role ?? "technician") as Role, phone: s?.phone ?? "", branch_code: s?.branch_code ?? "" });
    const needsBranch = f.role === "branch_manager";
    const dinfo = useDeptInfo(); const disc = dinfo.ofRole(f.role);
    const current = (zt.data ?? []).filter((x) => s && x.staff_id === s.id);
    // zones: fire-safety technicians keep them in fire_staff_zones, refrigeration / AC in zone_technicians. The other built-in roles do not work by zone.
    const fire = f.role === "technician"; const byZone = fire || !!disc; const roleChanged = !!s && f.role !== s.role;
    const need = byZone || roleChanged ? (s ? [zones, zt, fz] : [zones]) : []; const ready = need.every((x) => x.data !== undefined);
    // the picked zones (start: the current assignments, else the staff zone)
    const [picked, setPicked] = useState<string[] | null>(null);
    const zonesSel = picked ?? (fire ? (s ? fireZonesOf(fz.data ?? [], s) : []) : current.filter((x) => x.discipline === disc).map((x) => x.zone_id).length
      ? current.filter((x) => x.discipline === disc).map((x) => x.zone_id) : s?.zone_id && disc ? [s.zone_id] : []);
    const [busy, setBusy] = useState(false);
    // zones of departments linked to a built-in role follow the role; others stay unless the person stops being a "custom" user
    const managed = (d: string) => !!dinfo.by(d)?.builtin_role || f.role !== "custom";
    /** what a new role takes away, before it is saved */
    function roleImpact(): string {
      const gone = current.filter((x) => x.discipline !== disc && managed(x.discipline)).map((x) => x.zone_id);
      const goneFire = s!.role === "technician" && settings.data?.tech_store_scope === "zone" ? fireZonesOf(fz.data ?? [], s!) : [];
      const n = stores.data?.filter((x) => x.active && x.assigned_tech_id === s!.id).length;
      const list = (ids: string[]) => [...new Set(ids)].map(zoneName).join("، ");
      return [fill(t("org_roleChange"), { name: s!.full_name, from: t(`role_${s!.role}` as TKey), to: t(`role_${f.role}` as TKey) }),
        gone.length ? fill(t("org_roleZonesLost"), { zones: list(gone) }) : "",
        goneFire.length && f.role !== "admin" ? fill(t("org_roleFireZones"), { zones: list(goneFire) }) : "",
        n === undefined ? t("org_countUnknown") : n && !fire && f.role !== "admin" ? fill(t("org_roleStores"), { n: nf(n) }) : ""].filter(Boolean).join(" ");
    }
    async function save() {
      if (!ready || (roleChanged && !(await ask(roleImpact(), true)))) return;
      setBusy(true);
      try {
        // the user and their zones are stored together or not at all (migration 41)
        await rpc("admin_save_staff", { p: { id: s?.id, updated_at: s?.updated_at, full_name: f.full_name.trim(), role: f.role, phone: latinDigits(f.phone).trim() || null,
          zone_id: byZone ? mainZone(zonesSel, s?.zone_id) : s?.zone_id ?? null, branch_code: needsBranch ? f.branch_code || null : null,
          zones: disc ? zonesSel : [], ...(fire ? { fire_zones: zonesSel } : {}) } });
        await inv("staff", "dashboard", "zone-techs", "fire-zones"); toast(t("saved"), "ok"); onClose();
      } catch (e) { toastErr(e); await inv("staff", "zone-techs", "fire-zones"); }
      finally { setBusy(false); }
    }
    return (
      <Modal title={s ? s.full_name : t("addStaff")} onClose={onClose} footer={<><button className="btn" onClick={onClose}>{t("cancel")}</button><button className="btn pri" disabled={!f.full_name.trim() || busy || !ready || (needsBranch && !f.branch_code)} onClick={save}>{t("save")}</button></>}>
        {node}
        <div style={{ display: "grid", gap: 12 }}>
          <Field label={t("fullName")}><input className="input" maxLength={80} value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} /></Field>
          <Field label={t("role")} hint={s && s.id === me?.id ? t("org_ownRole") : fire ? t("org_fireRoleHint") : undefined}><select className="input" disabled={!!s && s.id === me?.id} data-testid="staff-role" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>{ROLES.map((r) => <option key={r} value={r}>{t(`role_${r}` as TKey)}</option>)}</select></Field>
          {needsBranch && <Field label={t("branch")} hint={t("branchHint")} error={!f.branch_code ? t("branchRequired") : undefined}>
            <select className="input" value={f.branch_code} onChange={(e) => setF({ ...f, branch_code: e.target.value })}><option value="">—</option>{branches.data?.map((b) => <option key={b.store_code} value={b.store_code}>{b.name} · {b.store_code}</option>)}</select></Field>}
          <Loaded of={need}>{() => byZone ? (
            <Field label={t("techZones")} hint={!fire ? t("techZonesHint") : settings.data?.tech_store_scope === "zone" ? t("org_fireZonesZone") : settings.data ? fill(t("org_fireZonesAssigned"), { setting: t("scopeAssigned") }) : undefined}>
              <div className="chips" role="group" aria-label={t("techZones")} data-testid="staff-zone-chips">
                {zones.data?.map((z) => (
                  <button key={z.id} type="button" className="chip" aria-pressed={zonesSel.includes(z.id)}
                    onClick={() => setPicked(zonesSel.includes(z.id) ? zonesSel.filter((x) => x !== z.id) : [...zonesSel, z.id])}>{zoneName(z.id)}</button>
                ))}
              </div>
            </Field>
          ) : f.role === "maintenance_manager" ? <p className="code" style={{ margin: 0 }} data-testid="mm-scope-hint">{t("mmHint")} → {t("maintSettings")}</p> : null}</Loaded>
          <Field label={t("phone")} hint={t("phoneLoginHint")}><input className="input" dir="ltr" inputMode="tel" maxLength={30} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        </div>
      </Modal>
    );
  }

function LoginForm({ s, mode, run, onClose }: { s: StaffT; mode: "create" | "reset"; run: (name: string, body: Record<string, unknown>) => Promise<boolean>; onClose: () => void }) {
    const { t } = useI18n(); const inv = useInvalidate(); const toast = useToast(); const toastErr = useErrorToast();
    const [u, setU] = useState(s.username ?? ""); const [p, setP] = useState(""); const [busy, setBusy] = useState(false);
    const okU = /^[a-z0-9._-]{3,32}$/.test(u);
    async function save() {
      setBusy(true);
      try {
        const ok = await run(s.full_name, mode === "create" ? { action: "create_login", staff_id: s.id, username: u, password: p } : { action: "reset_password", staff_id: s.id, password: p });
        await inv("staff"); if (ok) toast(t("saved"), "ok"); onClose();
      } catch (e) { toastErr(e); }
      setBusy(false);
    }
    return (
      <Modal title={`${t(mode === "create" ? "createLogin" : "resetPassword")} — ${s.full_name}`} onClose={onClose}
        footer={<><button className="btn" onClick={onClose}>{t("cancel")}</button><button className="btn pri" disabled={busy || !strong(p) || p.length > 72 || (mode === "create" && !okU)} onClick={save}>{t("save")}</button></>}>
        <div style={{ display: "grid", gap: 12 }}>
          {mode === "create" && <Field label={t("username")} hint="a-z 0-9 . _ -"><input className="input" dir="ltr" autoCapitalize="none" value={u} onChange={(e) => setU(e.target.value.toLowerCase())} /></Field>}
          <Field label={t("tempPassword")} hint={t("pwRule")} error={p.length > 72 ? t("org_passwordMax") : undefined}><input className="input" dir="ltr" type="text" autoComplete="off" value={p} onChange={(e) => setP(e.target.value)} /></Field>
        </div>
      </Modal>
    );
  }
