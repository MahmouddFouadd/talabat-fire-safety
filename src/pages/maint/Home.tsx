import { useMemo } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Shell } from "../../components/Shell";
import { Empty, ErrorBox, Kpi, Loaded, Loading } from "../../components/ui";
import { Icon } from "../../components/icons";
import { QuickEquipmentSearch } from "../../components/QuickEquipmentSearch";
import { useSettings, useStores, useZones } from "../../lib/api";
import { useChecklistAudits } from "../../lib/audits";
import { useManagerScopes, useMyTeam } from "../../lib/policies";
import { useAuth } from "../../lib/auth";
import { useAssets, useDue, useFaults, useWeekly, useZoneTechs } from "../../lib/maint";
import { repeatFaults } from "../../lib/rules";
import { FaultStatusPill, useWhen } from "./Faults";
import { Progress } from "../admin/Weekly";
import { useDeptInfo } from "../../lib/filters";
import { useI18n, type TKey } from "../../lib/i18n";
import type { Asset } from "../../lib/types";
import { notDenied, useCan, useMyAccess } from "../../lib/access";
import { TypeName } from "../../components/TypeName";

const cairoDaysAgo = (n: number) => new Date(Date.now() - n * 86400_000).toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });

/** Role KPIs (branch manager / refrigeration technician): counted from the faults RLS returns to this user — own branch or own zones. */
function FaultKpis({ manager }: { manager: boolean }) {
  const { t } = useI18n(); const nav = useNavigate(); const when = useWhen();
  const all = useFaults({ recent: true });
  if (!all.data) return <Loaded of={[all]}>{() => null}</Loaded>;
  const l = all.data ?? [];
  const since = Date.now() - 30 * 86400_000;
  const open = l.filter((x) => x.status === "open").length; const prog = l.filter((x) => x.status === "in_progress").length;
  const resolved = l.filter((x) => x.status === "resolved" && x.resolved_at && Date.parse(x.resolved_at) >= since).length;
  const repeat = repeatFaults(l).length;
  const latest = l.filter((x) => x.status !== "resolved").slice(0, 3);
  return (
    <section style={{ marginBottom: 14 }} data-testid="role-kpis">
      <div className="grid g4">
        <Kpi dot="bad" label={t("is_open")} value={open} onClick={() => nav("/faults?status=open")} />
        <Kpi dot="info" label={t("is_in_progress")} value={prog} onClick={() => nav("/faults?status=in_progress")} />
        <Kpi dot="ok" label={t("resolved30")} value={resolved} onClick={() => nav(`/faults?status=resolved&rfrom=${cairoDaysAgo(30)}`)} />
        <Kpi dot="warn" label={t("repeatFaults")} value={repeat} hint={t("repeatHint")} onClick={() => nav("/faults?repeat=1")} />
      </div>
      {manager && latest.length > 0 && (
        <div className="rowlist" style={{ marginTop: 10 }} data-testid="latest-reports">
          {latest.map((f) => (
            <Link key={f.id} to={`/faults/${f.id}`} className="rowitem one">
              <span className="rowhead"><b className="num">{f.asset_label}</b><FaultStatusPill s={f.status} /></span>
              <span className="clamp" dir="auto">{f.description}</span><span className="code">{when(f.reported_at)}</span>
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}

/** Home of the maintenance roles: KPIs of their own scope (each opens the matching list), the branches they serve
    and the registered equipment there. ?due=overdue|due narrows the units to those needing preventive maintenance. */
export default function MaintHome() {
  const { staff } = useAuth();
  return staff?.role === "maintenance_manager" ? <ManagerHome /> : staff?.role === "custom" ? <CustomHome /> : <RoleHome />;
}

/** A user on a role the admin built (Settings → Users & access): the work assigned to them first, then what their
    permissions open. Every list is what the database returns for their scope. */
function CustomHome() {
  const { t, nf } = useI18n(); const nav = useNavigate(); const when = useWhen();
  const { staff } = useAuth(); const can = useCan(); const access = useMyAccess();
  const faults = useFaults({ status: "active" }); const stores = useStores(); const assets = useAssets(null);
  const title = t("ac_myWork");
  // a list that did not load is an error, never "0" or "no permissions"
  const lists = [access, ...(can("faults.view") ? [faults] : []), ...(can("equipment.view") ? [stores, assets] : [])];
  if (lists.some((x) => x.data === undefined)) return <Shell title={title}><Loaded of={lists}>{() => null}</Loaded></Shell>;
  if (!access.data?.perms.length) return <Shell title={title}><div className="banner warn" data-testid="no-perms">{t("ac_noPerms")}</div></Shell>;
  const f = faults.data ?? [];
  const mine = f.filter((x) => x.assigned_to === staff?.id);
  const byStore = new Map<string, Asset[]>();
  (assets.data ?? []).filter((a) => a.active).forEach((a) => byStore.set(a.store_code, [...(byStore.get(a.store_code) ?? []), a]));
  return (
    <Shell title={title} actions={can("faults.report") ? <Link className="btn pri" to="/faults/new" data-testid="home-report"><Icon name="bell" size={16} />{t("reportFault")}</Link> : undefined}>
      {(can("equipment.view") || can("equipment.history")) && <QuickEquipmentSearch />}
      {!["faults.view", "equipment.view", "equipment.history"].some(can) && <p className="muted" data-testid="use-menu">{t("mnt_useMenu")}</p>}
      {can("faults.view") && (
        <>
          <div className="grid g4" data-testid="custom-kpis" style={{ marginBottom: 12 }}>
            <Kpi dot="info" label={t("ac_assignedToMe")} value={mine.length} />
            <Kpi dot="bad" label={t("is_open")} value={f.filter((x) => x.status === "open").length} onClick={() => nav("/faults?status=open")} />
            <Kpi dot="info" label={t("is_in_progress")} value={f.filter((x) => x.status === "in_progress").length} onClick={() => nav("/faults?status=in_progress")} />
          </div>
          <section className="card glass" style={{ padding: 14, marginBottom: 12 }}>
            <h3 style={{ marginTop: 0 }}>{t("ac_assignedToMe")}</h3>
            {!mine.length ? <Empty text={t("ac_noAssigned")} /> : (
              <div className="rowlist" data-testid="my-assigned">
                {mine.map((x) => (
                  <Link key={x.id} to={`/faults/${x.id}`} className="rowitem one">
                    <span className="rowhead"><span><b className="num">{x.asset_label}</b> · <TypeName code={x.type_code} /></span><FaultStatusPill s={x.status} /></span>
                    <span className="clamp" dir="auto">{x.description}</span><span className="code">{x.store_code} · {when(x.reported_at)}</span>
                  </Link>
                ))}
              </div>
            )}
          </section>
        </>
      )}
      {can("equipment.view") && (stores.data ?? []).some((s) => byStore.has(s.store_code)) && (
        <div className="storelist" data-testid="custom-units">
          {(stores.data ?? []).filter((s) => s.active && byStore.has(s.store_code)).map((s) => (
            <article key={s.store_code} className="sc">
              <h3 style={{ margin: 0 }}>{s.name}</h3>
              <div className="code num">{s.store_code} · {nf(byStore.get(s.store_code)!.length)} {t("unitsCount")}</div>
              <div className="chips">
                {byStore.get(s.store_code)!.map((a) => (
                  <Link key={a.id} to={`/asset/${a.id}`} className="chip num" style={{ textDecoration: "none" }}>{a.label}</Link>
                ))}
              </div>
            </article>
          ))}
        </div>
      )}
    </Shell>
  );
}

/** Maintenance manager: what needs a decision now, inside their scope (RLS returns only that scope). */
function ManagerHome() {
  const { t, nf } = useI18n(); const nav = useNavigate(); const scopes = useManagerScopes();
  const faults = useFaults({ status: "active" }); const due = useDue(null); const audits = useChecklistAudits({ status: "submitted" }); const team = useMyTeam();
  const settings = useSettings();
  if (!faults.data || !due.data) return <Shell title={t("managerHome")}><Loaded of={[faults, due]}>{() => null}</Loaded></Shell>;
  const f = faults.data ?? []; const d = due.data ?? [];
  const n = (st: string) => f.filter((x) => x.status === st).length;
  return (
    <Shell title={t("managerHome")}>
      {scopes.data && !scopes.data.some((x) => x.effect === "allow") && <div className="banner warn" role="status" data-testid="mm-no-scope">{t("mmNoScope")}</div>}
      <QuickEquipmentSearch />
      <div className="grid g4" data-testid="manager-kpis">
        <Kpi dot="info" label={t("pendingCloses")} value={n("pending_close")} onClick={() => nav("/faults?status=pending_close")} />
        <Kpi dot="warn" label={t("pendingReview")} value={settings.data?.mm_can_review_audits === false ? null : audits.data?.length ?? null} onClick={() => nav("/audits?status=submitted")} />
        <Kpi dot="bad" label={t("is_open")} value={n("open")} onClick={() => nav("/faults?status=open")} />
        <Kpi dot="info" label={t("is_in_progress")} value={n("in_progress")} onClick={() => nav("/faults?status=in_progress")} />
        <Kpi dot="bad" label={t("due_overdue")} value={d.filter((x) => x.status === "overdue").length} onClick={() => nav("/due?status=overdue")} />
        <Kpi dot="warn" label={t("due_due")} value={d.filter((x) => x.status === "due").length} onClick={() => nav("/due?status=due")} />
        <Kpi dot="info" label={t("due_unapproved")} value={d.filter((x) => x.status === "unapproved").length} onClick={() => nav("/due?status=unapproved")} />
      </div>
      <section className="card glass" style={{ padding: 14, marginTop: 14 }}>
        <h3 style={{ marginTop: 0 }}>{t("myTeam")}</h3>
        {team.isLoading ? <Loading /> : team.error ? <ErrorBox error={team.error} onRetry={() => team.refetch()} /> : !(team.data ?? []).length ? <Empty text={t("noTeam")} /> : (
          <div className="rowlist" data-testid="my-team">
            {(team.data ?? []).map((m) => (
              <div key={m.staff_id} className="rowitem one"><span><b>{m.full_name}</b> · {t(`role_${m.role}` as TKey)}{m.active ? "" : ` (${t("inactive")})`}</span>
                <span className="code">{m.zones.join("، ")} · {nf(m.zones.length)}</span></div>
            ))}
          </div>
        )}
      </section>
    </Shell>
  );
}

function RoleHome() {
  const { t, lang, nf } = useI18n();
  const { staff } = useAuth();
  const role = staff?.role; const can = useCan();
  const [sp, setSp] = useSearchParams();
  const dueF = sp.get("due") === "overdue" || sp.get("due") === "due" ? (sp.get("due") as "overdue" | "due") : null;
  const stores = useStores(); const assets = useAssets(null); const zones = useZones(); const zt = useZoneTechs();
  const dinfo = useDeptInfo(); const category = dinfo.ofRole(role);   // the department of a built-in technician (Settings → Departments)
  const myZones = useMemo(() => (zt.data ?? []).filter((x) => x.staff_id === staff?.id).map((x) => zones.data?.find((z) => z.id === x.zone_id)).filter(Boolean),
    [zt.data, zones.data, staff?.id]);
  const byStore = useMemo(() => {
    const m = new Map<string, Asset[]>();
    (assets.data ?? []).filter((a) => a.active && (!category || a.category === category)).forEach((a) => m.set(a.store_code, [...(m.get(a.store_code) ?? []), a]));
    return m;
  }, [assets.data, category]);
  const title = role === "branch_manager" ? t("myBranch") : t("myZone");
  const tech = role === "refrigeration_tech" || role === "ac_tech";
  const due = useDue(tech ? category : null);
  const weekly = useWeekly(null);
  const dueOf = useMemo(() => new Map((due.data ?? []).map((d) => [d.asset_id, d])), [due.data]);
  const counts = useMemo(() => {
    const c = { overdue: 0, due: 0 };
    (due.data ?? []).forEach((d) => { if (d.status === "overdue") c.overdue += 1; else if (d.status === "due") c.due += 1; });
    return c;
  }, [due.data]);

  if (!stores.data || !assets.data || !zt.data || !zones.data) return <Shell title={title}><Loaded of={[stores, assets, zt, zones]}>{() => null}</Loaded></Shell>;
  if (role === "branch_manager" && !staff?.branch_code) return <Shell title={title}><div className="banner warn">{t("noBranch")}</div></Shell>;
  if (role !== "branch_manager" && myZones.length === 0) return <Shell title={title}><div className="banner warn">{t("noAssignment")}</div></Shell>;

  return (
    <Shell title={title} actions={role === "branch_manager" ? can("faults.report") && <><Link className="btn pri" to="/faults/new" data-testid="home-report"><Icon name="bell" size={16} />{t("reportFault")}</Link><Link className="btn" to="/fire/new" data-testid="home-fire"><Icon name="flame" size={16} />{t("fr_report")}</Link></>
      : tech && can("audits.perform") ? <Link className="btn pri" to="/audits/new" data-testid="home-audit"><Icon name="inspections" size={16} />{t("startAudit")}</Link> : undefined}>
      <QuickEquipmentSearch />
      {tech && weekly.data?.rows.map((r) => (
        <section key={r.discipline} className="card glass" style={{ padding: 14, marginBottom: 12 }} data-testid="my-week">
          <div className="q" style={{ margin: "0 0 6px" }}>{t("myWeek")} <span className="code num">({weekly.data!.week_start} → {weekly.data!.week_end})</span></div>
          <Progress r={r} mine />
        </section>
      ))}
      {(role === "branch_manager" || role === "refrigeration_tech" || role === "ac_tech") && <FaultKpis manager={role === "branch_manager"} />}
      {tech && due.error && !due.data && <ErrorBox error={due.error} onRetry={() => due.refetch()} />}
      {tech && due.data && (
        due.data.every((d) => d.status === "no_plan") ? <p className="muted" data-testid="due-summary">{t("noPlanSet")} — {t("plans")}</p> : (
          <div className="grid g2" style={{ marginBottom: 12 }} data-testid="due-summary">
            <Kpi dot="bad" label={t("due_overdue")} value={counts.overdue} onClick={() => setSp(dueF === "overdue" ? {} : { due: "overdue" })} />
            <Kpi dot="warn" label={t("due_due")} value={counts.due} hint={t("dueSoonHint")} onClick={() => setSp(dueF === "due" ? {} : { due: "due" })} />
          </div>
        )
      )}
      {dueF && <div className="chips" style={{ marginBottom: 8 }}><button className="pill p-info" onClick={() => setSp({})} data-testid="clear-due">{t(`due_${dueF}` as TKey)} ×</button></div>}
      {role !== "branch_manager" && (
        <p className="muted" data-testid="my-zones">{t("assignedZones")}: {myZones.map((z) => (lang === "ar" ? z!.name_ar : z!.name_en)).join(" · ")}</p>
      )}
      {!stores.data?.length ? <Empty /> : (
        <div className="storelist" data-testid="maint-stores">
          {stores.data.filter((s) => s.active && (!dueF || (byStore.get(s.store_code) ?? []).some((a) => dueOf.get(a.id)?.status === dueF))).map((s) => {
            const list = (byStore.get(s.store_code) ?? []).filter((a) => !dueF || dueOf.get(a.id)?.status === dueF);
            return (
              <article key={s.store_code} className="sc">
                <h3 style={{ margin: 0 }}>{s.name}</h3>
                <div className="code num">{s.store_code} · {nf(list.length)} {t("unitsCount")}</div>
                {list.length === 0 ? <p className="muted" style={{ margin: 0 }}>{t("noEquipment")}</p> : (
                  <div className="chips">
                      {list.map((a) => {
                        const d = dueOf.get(a.id);
                        const st = d && d.status !== "no_plan" ? d.status : null;
                        const chk = dinfo.check(a.category);
                        // no periodic form for this department, or the admin took the permission away: open the history instead
                        const form = tech && chk !== "none" && (chk === "periodic" ? notDenied(role, can, "maintenance.perform") : notDenied(role, can, "audits.perform"));
                        const label = form ? `${a.label} — ${t(chk === "periodic" ? "doPeriodic" : "mnt_weekly")}${st ? ` (${t(`due_${st}` as TKey)})` : ""}` : `${a.label} — ${t("unitHistory")}`;
                        return (
                          <Link key={a.id} to={form ? `/service/${a.id}` : `/asset/${a.id}`} className={`chip num ${st === "overdue" ? "due-bad" : st === "due" ? "due-warn" : ""}`}
                            title={label} aria-label={label} style={{ display: "inline-flex", gap: 4, alignItems: "center", textDecoration: "none" }}>
                            <Icon name={dinfo.icon(a.category)} size={14} />{a.label}
                          </Link>
                        );
                      })}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </Shell>
  );
}
