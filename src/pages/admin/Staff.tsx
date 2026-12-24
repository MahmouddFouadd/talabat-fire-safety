import { useRef, useState } from "react";
import { Shell } from "../../components/Shell";
import { ActionMenu, Empty, ErrorBox, Field, Loading, Modal, useConfirm, useErrorToast, useToast } from "../../components/ui";
import { Icon } from "../../components/icons";
import { adminUsers, useInvalidate, useStaff, useStoreStatus, useStores, useZones } from "../../lib/api";
import { supabase } from "../../lib/supabase";
import { latinDigits, useAuth } from "../../lib/auth";
import { useI18n, type TKey } from "../../lib/i18n";
import { strong } from "../ChangePassword";
import { PinDialog } from "../../components/PinDialog";
import { useQuery } from "@tanstack/react-query";
import { ROLES, type Role, type Staff as StaffT } from "../../lib/types";
import { useZoneTechs } from "../../lib/maint";
import { useDeptInfo } from "../../lib/filters";

/** built-in technicians (refrigeration / AC) work in zones of their department through zone_technicians (one or more zones);
    the department of each built-in role comes from Settings → Departments. Other departments' zone technicians are set on the zone-technicians screen. */
const useColdDisc = () => { const d = useDeptInfo(); return (r: Role) => d.ofRole(r); };

export default function Staff() {
  const { t, nf, lang } = useI18n();
  const staff = useStaff(); const zones = useZones(); const stores = useStoreStatus(); const zt = useZoneTechs(); const { staff: me } = useAuth(); const coldDisc = useColdDisc();
  const inv = useInvalidate(); const toast = useToast(); const toastErr = useErrorToast(); const { ask, node } = useConfirm();
  const [edit, setEdit] = useState<StaffT | "new" | null>(null);
  const [login, setLogin] = useState<{ s: StaffT; mode: "create" | "reset" } | null>(null);
  const [pinFor, setPinFor] = useState<StaffT | null>(null);
  const pins = useQuery({ queryKey: ["pin-list"], queryFn: async () => { const { data, error } = await supabase.rpc("admin_pin_list"); if (error) throw error; return new Set((data as string[]) ?? []); } });
  const zoneName = (id: string | null) => { const z = zones.data?.find((x) => x.id === id); return z ? (lang === "ar" ? z.name_ar : z.name_en) : "—"; };

  async function removeUser(s: StaffT) {
    if (!(await ask(`${t("deleteConfirm")} ${s.full_name}؟`, true))) return;
    try {
      await adminUsers({ action: "delete", staff_id: s.id });   // Edge Function: checks history, last admin, removes login
      await inv("staff", "stores", "store-status", "dashboard"); toast(t("deleted"), "ok");
    } catch (e) { toastErr(e); }
  }
  async function signOutEverywhere(s: StaffT) {
    if (!(await ask(`${t("signOutAllConfirm")} ${s.full_name}؟`))) return;
    try { await adminUsers({ action: "sign_out_everywhere", staff_id: s.id }); toast(t("saved"), "ok"); } catch (e) { toastErr(e); }
  }
  async function toggle(s: StaffT) {
    if (!(await ask(`${t(s.active ? "deactivate" : "activate")}: ${s.full_name}?`, s.active))) return;
    try { await adminUsers({ action: "set_active", staff_id: s.id, active: !s.active }); await inv("staff"); toast(t("saved"), "ok"); } catch (e) { toastErr(e); }
  }

  return (
    <Shell title={t("staff")} actions={<button className="btn pri" onClick={() => setEdit("new")}><Icon name="plus" size={16} />{t("addStaff")}</button>}>
      {staff.isLoading ? <Loading /> : staff.error ? <ErrorBox error={staff.error} /> : !staff.data?.length ? <Empty /> : (
        <div className="card glass" style={{ padding: "6px 16px" }}>
          <div className="tw"><table className="t cards">
            <thead><tr><th>{t("name")}</th><th>{t("role")}</th><th>{t("zone")}</th><th>{t("stores")}</th><th>{t("login")}</th><th>{t("status")}</th><th /></tr></thead>
            <tbody>{staff.data.map((s) => (
              <tr key={s.id}>
                <td><b>{s.full_name}</b><div className="code num" dir="ltr" style={{ textAlign: "start" }}>{s.username ?? "—"}{s.legacy_code ? ` · ${s.legacy_code}` : ""}</div><div className="code phone-only">{t(`role_${s.role}` as TKey)}{s.role === "branch_manager" && s.branch_code ? ` · ${s.branch_code}` : ""}</div></td>
                <td className="mh">{t(`role_${s.role}` as TKey)}{s.role === "branch_manager" && s.branch_code ? <div className="code num">{s.branch_code}</div> : null}</td>
                <td className="mh" data-testid="staff-zones">{coldDisc(s.role)
                  ? (zt.data ?? []).filter((x) => x.staff_id === s.id && x.discipline === coldDisc(s.role)).map((x) => zoneName(x.zone_id)).join("، ") || "—"
                  : zoneName(s.zone_id)}</td>
                <td className="mh num">{s.role === "technician" || s.role === "admin" ? nf(stores.data?.filter((x) => x.assigned_tech_id === s.id).length ?? 0) : "—"}</td>
                <td className="mh">{s.auth_user_id ? <span className="pill p-ok">✓</span> : <span className="pill p-none">{t("noLogin")}</span>} {pins.data?.has(s.id) && <span className="pill p-info">PIN</span>}</td>
                <td><span className={`pill ${s.active ? "p-ok" : "p-none"}`}>{t(s.active ? "active" : "inactive")}</span></td>
                <td className="row-acts"><div className="flow">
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
      {login && <LoginForm s={login.s} mode={login.mode} onClose={() => setLogin(null)} />}
      {node}
    </Shell>
  );
}

function StaffForm({ s, onClose }: { s: StaffT | null; onClose: () => void }) {
    const { t, lang } = useI18n(); const zones = useZones(); const branches = useStores(); const zt = useZoneTechs(); const inv = useInvalidate(); const toast = useToast(); const toastErr = useErrorToast();
    const zoneName = (id: string | null) => { const z = zones.data?.find((x) => x.id === id); return z ? (lang === "ar" ? z.name_ar : z.name_en) : "—"; };
    const [f, setF] = useState({ full_name: s?.full_name ?? "", role: (s?.role ?? "technician") as Role, zone_id: s?.zone_id ?? "", phone: s?.phone ?? "", branch_code: s?.branch_code ?? "" });
    const needsBranch = f.role === "branch_manager";
    const dinfo = useDeptInfo(); const disc = dinfo.ofRole(f.role);
    // assignments this form manages: the departments linked to a built-in role (others are kept unless the person stops being a "custom" user)
    const managed = (d: string) => !!dinfo.by(d)?.builtin_role || f.role !== "custom";
    const current = (zt.data ?? []).filter((x) => s && x.staff_id === s.id);
    // the zones picked for a refrigeration / AC technician (start: their current assignments, else the staff zone)
    const [picked, setPicked] = useState<string[] | null>(null);
    const zonesSel = picked ?? (current.filter((x) => x.discipline === disc).map((x) => x.zone_id).length
      ? current.filter((x) => x.discipline === disc).map((x) => x.zone_id) : s?.zone_id && disc ? [s.zone_id] : []);
    const [busy, setBusy] = useState(false);
    // set once a new user is stored: a retry after a failed zone step updates them instead of adding a second one
    const saved = useRef(s?.id ?? null);
    async function save() {
      setBusy(true);
      try {
        // a branch is kept only for branch managers (the database refuses it on other roles)
        const row = { full_name: f.full_name.trim(), role: f.role, zone_id: (disc ? zonesSel[0] : f.zone_id) || null, phone: latinDigits(f.phone).trim() || null,
          branch_code: needsBranch ? f.branch_code || null : null };
        const r = saved.current ? await supabase.from("staff").update(row).eq("id", saved.current).select("id").single() : await supabase.from("staff").insert(row).select("id").single();
        if (r.error) throw r.error;
        const id = (r.data as { id: string }).id; saved.current = id;
        // zone assignments: exactly the zones picked, in this technician's section (migration 23 adds the first one on the server too)
        const { data: have, error: e1 } = await supabase.from("zone_technicians").select("zone_id, discipline").eq("staff_id", id);
        if (e1) throw e1;
        for (const h of (have ?? []) as { zone_id: string; discipline: string }[]) {
          if ((h.discipline === disc && zonesSel.includes(h.zone_id)) || !managed(h.discipline)) continue;
          const d = await supabase.from("zone_technicians").delete().eq("staff_id", id).eq("zone_id", h.zone_id).eq("discipline", h.discipline);
          if (d.error) throw d.error;
        }
        if (disc) for (const z of zonesSel) {
          if ((have ?? []).some((h: { zone_id: string; discipline: string }) => h.zone_id === z && h.discipline === disc)) continue;
          const ins = await supabase.from("zone_technicians").upsert({ zone_id: z, staff_id: id, discipline: disc }, { onConflict: "zone_id,staff_id,discipline", ignoreDuplicates: true });
          if (ins.error) throw ins.error;
        }
        await inv("staff", "dashboard", "zone-techs"); toast(t("saved"), "ok"); onClose();
      } catch (e) { toastErr(e); await inv("staff", "zone-techs"); }
      finally { setBusy(false); }
    }
    return (
      <Modal title={s ? s.full_name : t("addStaff")} onClose={onClose} footer={<><button className="btn" onClick={onClose}>{t("cancel")}</button><button className="btn pri" disabled={!f.full_name.trim() || busy || (needsBranch && !f.branch_code)} onClick={save}>{t("save")}</button></>}>
        <div style={{ display: "grid", gap: 12 }}>
          <Field label={t("fullName")}><input className="input" maxLength={80} value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} /></Field>
          <Field label={t("role")}><select className="input" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>{ROLES.map((r) => <option key={r} value={r}>{t(`role_${r}` as TKey)}</option>)}</select></Field>
          {needsBranch && <Field label={t("branch")} hint={t("branchHint")} error={!f.branch_code ? t("branchRequired") : undefined}>
            <select className="input" value={f.branch_code} onChange={(e) => setF({ ...f, branch_code: e.target.value })}><option value="">—</option>{branches.data?.map((b) => <option key={b.store_code} value={b.store_code}>{b.name} · {b.store_code}</option>)}</select></Field>}
          {disc ? (
            <Field label={t("techZones")} hint={t("techZonesHint")}>
              <div className="chips" role="group" aria-label={t("techZones")} data-testid="staff-zone-chips">
                {zones.data?.map((z) => (
                  <button key={z.id} type="button" className="chip" aria-pressed={zonesSel.includes(z.id)}
                    onClick={() => setPicked(zonesSel.includes(z.id) ? zonesSel.filter((x) => x !== z.id) : [...zonesSel, z.id])}>{zoneName(z.id)}</button>
                ))}
              </div>
            </Field>
          ) : f.role === "maintenance_manager" ? <p className="code" style={{ margin: 0 }} data-testid="mm-scope-hint">{t("mmHint")} → {t("maintSettings")}</p>
          : <Field label={t("zone")}><select className="input" value={f.zone_id} onChange={(e) => setF({ ...f, zone_id: e.target.value })}><option value="">—</option>{zones.data?.map((z) => <option key={z.id} value={z.id}>{zoneName(z.id)}</option>)}</select></Field>}
          <Field label={t("phone")} hint={t("phoneLoginHint")}><input className="input" dir="ltr" inputMode="tel" maxLength={30} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        </div>
      </Modal>
    );
  }

function LoginForm({ s, mode, onClose }: { s: StaffT; mode: "create" | "reset"; onClose: () => void }) {
    const { t } = useI18n(); const inv = useInvalidate(); const toast = useToast(); const toastErr = useErrorToast();
    const [u, setU] = useState(s.username ?? ""); const [p, setP] = useState(""); const [busy, setBusy] = useState(false);
    const okU = /^[a-z0-9._-]{3,32}$/.test(u);
    async function save() {
      setBusy(true);
      try {
        await adminUsers(mode === "create" ? { action: "create_login", staff_id: s.id, username: u, password: p } : { action: "reset_password", staff_id: s.id, password: p });
        await inv("staff"); toast(t("saved"), "ok"); onClose();
      } catch (e) { toastErr(e); }
      setBusy(false);
    }
    return (
      <Modal title={`${t(mode === "create" ? "createLogin" : "resetPassword")} — ${s.full_name}`} onClose={onClose}
        footer={<><button className="btn" onClick={onClose}>{t("cancel")}</button><button className="btn pri" disabled={busy || !strong(p) || (mode === "create" && !okU)} onClick={save}>{t("save")}</button></>}>
        <div style={{ display: "grid", gap: 12 }}>
          {mode === "create" && <Field label={t("username")} hint="a-z 0-9 . _ -"><input className="input" dir="ltr" autoCapitalize="none" value={u} onChange={(e) => setU(e.target.value.toLowerCase())} /></Field>}
          <Field label={t("tempPassword")} hint={t("pwRule")}><input className="input" dir="ltr" type="text" autoComplete="off" value={p} onChange={(e) => setP(e.target.value)} /></Field>
        </div>
      </Modal>
    );
  }
