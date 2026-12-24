import { useState } from "react";
import { Shell } from "../../components/Shell";
import { Empty, ErrorBox, Field, Loading, useConfirm, useErrorToast, useToast } from "../../components/ui";
import { Icon } from "../../components/icons";
import { useStaff } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useCan } from "../../lib/access";
import { unitDepts, useDepartments } from "../../lib/filters";
import { useI18n, type TKey } from "../../lib/i18n";
import { fill } from "../../lib/fill";
import { useTeamMembers, useTeamMutations, useTeamPeople, useTeamSettings, useTeams, type Team } from "../../lib/teams";

/** Teams: a scope for faults ("team = X" in a role), never a permission. The admin and "team.manage" holders (in
    their departments / zones) manage teams; team leads manage plain members only when the admin switches it on.
    Every change needs a reason and is kept: people who leave stay in the history. The database checks everything. */
export default function Teams() {
  const { t, lang, df } = useI18n(); const { staff: me } = useAuth(); const can = useCan();
  const teams = useTeams(); const members = useTeamMembers(); const settings = useTeamSettings(); const depts = useDepartments(); const staff = useStaff(); const people = useTeamPeople();
  const m = useTeamMutations(); const toast = useToast(); const toastErr = useErrorToast();
  const isAdmin = me?.role === "admin"; const manager = isAdmin || can("team.manage");
  const { ask, node } = useConfirm();
  const [nf, setNf] = useState({ name: "", department: "" });
  const [reason, setReason] = useState("");
  // the staff table is readable by the admin only: names and candidates come from team_people() for everybody else
  const name = (id: string) => people.data?.people[id]?.name ?? staff.data?.find((s) => s.id === id)?.full_name ?? id.slice(0, 8);
  const deptName = (c: string) => { const d = depts.data?.find((x) => x.code === c); return d ? (lang === "ar" ? d.name_ar : d.name_en) : c; };
  const run = async (p: Promise<unknown>) => { try { await p; toast(t("saved"), "ok"); return true; } catch (e) { toastErr(e); return false; } };
  /** asks first; the reason is used once: the next change needs its own */
  const change = async (text: string | null, p: () => Promise<unknown>, danger = false) => {
    if (text && !(await ask(text, danger))) return false;
    const ok = await run(p()); if (ok) setReason(""); return ok;
  };
  const why = reason.trim();
  const needReason = reason.trim().length < 3;
  const roleOf = (id: string) => people.data?.people[id]?.role ?? staff.data?.find((s) => s.id === id)?.role;
  const leadOf = (team: Team) => (members.data ?? []).some((x) => x.team_id === team.id && x.staff_id === me?.id && !x.left_at && x.role === "lead");
  const title = t("tm_teams");
  if (teams.isLoading || members.isLoading || people.isLoading) return <Shell title={title}><Loading /></Shell>;
  if (teams.error || people.error || members.error) return <Shell title={title}><ErrorBox error={teams.error ?? people.error ?? members.error} onRetry={() => [teams, people, members].forEach((x) => { if (x.error) void x.refetch(); })} /></Shell>;
  const list = teams.data ?? [];
  return (
    <Shell title={title}>
      {node}
      <p className="muted" style={{ marginTop: 0 }}>{t("tm_hint")}</p>
      {isAdmin && settings.data?.saved && (
        <section className="card glass" style={{ padding: 12, marginBottom: 12 }} data-testid="tm-settings">
          <label className="check" style={{ margin: 0 }}>
            <input type="checkbox" checked={settings.data.leads} onChange={async (e) => { const on = e.target.checked; if (await ask(t(on ? "tm_confirmLeadsOn" : "tm_confirmLeadsOff"))) await run(m.leads.mutateAsync(on)); }} data-testid="tm-leads-toggle" />{t("tm_leadsSetting")}
          </label>
          <p className="code" style={{ margin: "6px 0 0" }}>{t("tm_leadsHint")}</p>
        </section>
      )}
      <Field label={t("tm_reason")} hint={t("tm_reasonHint")}>
        <input className="input" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="tm-reason" />
      </Field>
      {manager && (
        <section className="card glass" style={{ padding: 12, margin: "12px 0", display: "grid", gap: 8 }} data-testid="tm-new">
          <div className="g2">
            <Field label={t("tm_name")}><input className="input" maxLength={80} value={nf.name} onChange={(e) => setNf({ ...nf, name: e.target.value })} data-testid="tm-new-name" /></Field>
            <Field label={t("departments")}>
              <select className="input" value={nf.department} onChange={(e) => setNf({ ...nf, department: e.target.value })} data-testid="tm-new-dept">
                <option value="">—</option>
                {unitDepts(depts.data).map((d) => <option key={d.code} value={d.code}>{deptName(d.code)}</option>)}
              </select>
            </Field>
          </div>
          <button className="btn pri" style={{ justifySelf: "start" }} disabled={!nf.name.trim() || !nf.department || needReason}
            onClick={async () => { if (await change(null, () => m.save.mutateAsync({ name: nf.name.trim(), department: nf.department, reason: why }))) setNf({ name: "", department: "" }); }}
            data-testid="tm-create"><Icon name="plus" size={16} />{t("tm_create")}</button>
        </section>
      )}
      {list.length === 0 ? <Empty text={t("tm_none")} /> : list.map((team) => {
        const cur = (members.data ?? []).filter((x) => x.team_id === team.id && !x.left_at);
        const past = (members.data ?? []).filter((x) => x.team_id === team.id && x.left_at);
        const lead = leadOf(team) && settings.data?.leads;
        const canEdit = manager || lead;
        const candidates = people.data
          ? (people.data.candidates[team.id] ?? []).map((id) => ({ id, full_name: name(id) }))
          : (staff.data ?? []).filter((s) => s.active && !cur.some((c) => c.staff_id === s.id) && s.role !== "admin");
        return (
          <section key={team.id} className="card glass" style={{ padding: 14, marginBottom: 12, display: "grid", gap: 8 }} data-testid={`team-${team.name}`}>
            <h3 style={{ margin: 0, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              {team.name} <span className="pill p-none">{deptName(team.department)}</span>{!team.active && <span className="pill p-warn">{t("inactive")}</span>}
              {manager && <button className="btn sm" style={{ marginInlineStart: "auto" }} disabled={needReason} data-testid={`tm-active-${team.name}`}
                onClick={() => change(fill(t(team.active ? "tm_confirmOff" : "tm_confirmOn"), { team: team.name, n: cur.length, reason: why }), () => m.save.mutateAsync({ id: team.id, name: team.name, department: team.department, active: !team.active, reason: why }), team.active)}>{t(team.active ? "tm_deactivate" : "tm_activate")}</button>}
            </h3>
            <div className="chips">
              {cur.length === 0 && <span className="pill p-warn">{t("tm_noMembers")}</span>}
              {cur.map((x) => (
                <span key={x.id} className={`pill ${x.role === "lead" ? "p-ok" : "p-info"}`} style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                  {name(x.staff_id)}{x.role === "lead" ? ` · ${t("tm_lead")}` : ""}
                  {canEdit && !(lead && !manager && (x.role === "lead" || x.staff_id === me?.id)) && (
                    <button className="iconbtn" style={{ width: 34, height: 34 }} disabled={needReason} aria-label={`${t("tm_remove")} ${name(x.staff_id)}`}
                      onClick={() => change(fill(t("tm_confirmRemove"), { name: name(x.staff_id), team: team.name, reason: why }), () => m.remove.mutateAsync({ team_id: team.id, staff_id: x.staff_id, reason: why }), true)}><Icon name="x" size={14} /></button>
                  )}
                </span>
              ))}
            </div>
            {canEdit && team.active && people.data && candidates.length === 0 && <p className="code" style={{ margin: 0 }} data-testid={`tm-nobody-${team.name}`}>{t("tm_nobody")}</p>}
            {canEdit && team.active && !(people.data && candidates.length === 0) && (
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <select className="input" style={{ maxWidth: 260 }} value="" disabled={needReason} aria-label={t("tm_add")} data-testid={`tm-add-${team.name}`}
                  onChange={(e) => { const [id, role] = e.target.value.split("|"); if (id) void change(fill(t("tm_confirmAdd"), { name: name(id), team: team.name, role: t(role === "lead" ? "tm_lead" : "tm_member"), reason: why }), () => m.add.mutateAsync({ team_id: team.id, staff_id: id, role: role as "member" | "lead", reason: why })); }}>
                  <option value="">{t("tm_add")}…</option>
                  {candidates.map((s) => (
                    <optgroup key={s.id} label={roleOf(s.id) ? `${s.full_name} — ${t(`role_${roleOf(s.id)}` as TKey)}` : s.full_name}>
                      <option value={`${s.id}|member`}>{t("tm_member")}</option>
                      {manager && <option value={`${s.id}|lead`}>{t("tm_lead")}</option>}
                    </optgroup>
                  ))}
                </select>
              </div>
            )}
            {past.length > 0 && (
              <details>
                <summary className="code">{t("tm_history")} ({past.length})</summary>
                <ul className="code" style={{ margin: "6px 0 0" }}>
                  {past.map((x) => <li key={x.id}>{name(x.staff_id)} · {df(x.joined_at.slice(0, 10))} → {df(x.left_at!.slice(0, 10))} · {x.remove_reason}</li>)}
                </ul>
              </details>
            )}
          </section>
        );
      })}
    </Shell>
  );
}
