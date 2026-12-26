import { Fragment, useEffect, useState, type ReactNode } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import { useI18n, type TKey } from "../lib/i18n";
import { BUILD, buildLabel } from "../lib/build";
import { useAuth } from "../lib/auth";
import { useDashboard } from "../lib/api";
import { useNotifications } from "../lib/maint";
import { Icon } from "./icons";
import { Modal, useConfirm, useErrorToast } from "./ui";
import { PinDialog } from "./PinDialog";
import type { Role } from "../lib/types";
import { DISC_ICON, DISC_LABEL, roleDiscipline } from "../lib/discipline";
import { useTeamMembers, useTeamSettings } from "../lib/teams";
import { BUILTIN_PERMS, useCan, useMyAccess } from "../lib/access";
import { SCREENS, mayOpen, type Screen } from "../lib/screens";
import { PasswordDialog } from "./PasswordForm";
import { OldDataBar, OutboxBar } from "./OutboxBar";

type Item = { to: string; key: TKey; icon: string; sec?: TKey };
/** admin navigation, grouped by area so no single discipline owns the menu */
const ADMIN: Item[] = [
  { to: "/admin", key: "dashboard", icon: "dashboard", sec: "sec_general" },
  { to: "/equipment", key: "equipmentHub", icon: "equipment", sec: "sec_general" },
  { to: "/admin/stores", key: "stores", icon: "stores", sec: "sec_general" },
  { to: "/admin/zones", key: "zones", icon: "zones", sec: "sec_general" },
  { to: "/admin/staff", key: "staff", icon: "staff", sec: "sec_general" },
  { to: "/teams", key: "tm_teams", icon: "staff", sec: "sec_general" },
  { to: "/admin/weekly", key: "weeklyAchievement", icon: "check", sec: "sec_general" },
  { to: "/admin/issues", key: "issues", icon: "issues", sec: "sec_fire" },
  { to: "/admin/inspections", key: "inspections", icon: "inspections", sec: "sec_fire" },
  { to: "/admin/equipment", key: "equipment", icon: "equipment", sec: "sec_fire" },
  { to: "/admin/reports", key: "reports", icon: "reports", sec: "sec_fire" },
  { to: "/admin/assets", key: "maintEquipment", icon: "fridge", sec: "sec_cold" },
  { to: "/faults", key: "fridgeFaults", icon: "wrench", sec: "sec_cold" },
  { to: "/audits", key: "checklistAudits", icon: "inspections", sec: "sec_cold" },
  { to: "/admin/audit-templates", key: "auditTemplates", icon: "audit", sec: "sec_cold" },
  { to: "/admin/performance", key: "techPerformance", icon: "reports", sec: "sec_cold" },
  { to: "/admin/labels", key: "labels", icon: "qr", sec: "sec_cold" },
  { to: "/admin/settings", key: "settings", icon: "settings", sec: "sec_admin" },
  { to: "/admin/maintenance-settings", key: "maintSettings", icon: "settings", sec: "sec_admin" },
  { to: "/admin/access", key: "ac_title", icon: "staff", sec: "sec_admin" },
  { to: "/admin/notifications", key: "notifMonitor", icon: "bell", sec: "sec_admin" },
  { to: "/admin/audit", key: "audit", icon: "audit", sec: "sec_admin" },
];
/** short names for the phone's bottom bar (the full name stays the button's accessible name) */
const SHORT: Partial<Record<TKey, TKey>> = { dashboard: "ui_home", issues: "ui_fireIssues", fridgeFaults: "ac_faults", managerHome: "ui_home", w_maintDue: "ui_due", techPerformance: "ui_perf",
  rfFaults: "ac_faults", acFaults: "ac_faults", es_title: "ui_search", notifications: "ui_alerts", branchAudits: "checklistAudits", reportFault: "ui_report", fr_nav: "fr_navShort", history: "ac_history" };
/** the four admin items on the phone's bottom bar; everything else is under "More" */
const ADMIN_MOBILE = ["/admin", "/admin/stores", "/admin/issues", "/faults"];
const TECH: Item[] = [
  { to: "/tech", key: "myStores", icon: "myStores" },
  { to: "/my-issues", key: "fi_myIssues", icon: "issues" },
  { to: "/tech/history", key: "history", icon: "history" },
  { to: "/inbox", key: "notifications", icon: "bell" },
];
/** the menu of each role in its own words and order; screens it may not open are left out, extra permissions add OPENED below */
const ROLE_NAV: Partial<Record<Role, Item[]>> = {
  technician: TECH,
  custom: [{ to: "/m", key: "ac_myWork", icon: "dashboard" }, { to: "/inbox", key: "notifications", icon: "bell" }],
  branch_manager: [
    { to: "/m", key: "myBranch", icon: "stores" }, { to: "/faults/new", key: "reportFault", icon: "issues" },
    { to: "/faults", key: "myReports", icon: "report" }, { to: "/fire", key: "fr_nav", icon: "flame" }, { to: "/audits", key: "branchAudits", icon: "inspections" },
    { to: "/equipment", key: "equipmentHub", icon: "equipment" }, { to: "/inbox", key: "notifications", icon: "bell" },
  ],
  maintenance_manager: [
    { to: "/m", key: "managerHome", icon: "dashboard" }, { to: "/faults", key: "fridgeFaults", icon: "wrench" },
    { to: "/audits", key: "checklistAudits", icon: "inspections" }, { to: "/due", key: "w_maintDue", icon: "timeline" },
    { to: "/equipment", key: "equipmentHub", icon: "equipment" },
    { to: "/performance", key: "techPerformance", icon: "reports" }, { to: "/inbox", key: "notifications", icon: "bell" },
  ],
  refrigeration_tech: [
    { to: "/m", key: "myZone", icon: "fridge" }, { to: "/audits", key: "checklistAudits", icon: "inspections" }, { to: "/faults", key: "rfFaults", icon: "wrench" },
    { to: "/equipment", key: "equipmentHub", icon: "equipment" }, { to: "/inbox", key: "notifications", icon: "bell" },
  ],
  ac_tech: [
    { to: "/m", key: "myZone", icon: "ac" }, { to: "/audits", key: "checklistAudits", icon: "inspections" }, { to: "/faults", key: "acFaults", icon: "wrench" },
    { to: "/equipment", key: "equipmentHub", icon: "equipment" }, { to: "/inbox", key: "notifications", icon: "bell" },
  ],
};
/** screens a permission can open for any role */
const OPENED: Item[] = [
  { to: "/faults/new", key: "reportFault", icon: "issues" },
  { to: "/faults", key: "ac_faults", icon: "wrench" },
  { to: "/equipment", key: "equipmentHub", icon: "equipment" },
  { to: "/audits", key: "checklistAudits", icon: "inspections" },
  { to: "/due", key: "w_maintDue", icon: "timeline" },
  { to: "/performance", key: "techPerformance", icon: "reports" },
  { to: "/admin/assets", key: "maintEquipment", icon: "fridge" },
  { to: "/plans", key: "secPlans", icon: "timeline" },
  { to: "/admin/audit-templates", key: "auditTemplates", icon: "audit" },
  { to: "/teams", key: "tm_teams", icon: "staff" },
  { to: "/admin/labels", key: "labels", icon: "qr" },
];
/** the menu of a person (not the admin); teams = "team.manage" or a lead the admin lets manage members */
function navFor(role: Role, perms: string[], teams: boolean): Item[] {
  const may = (i: Item) => (i.to === "/teams" ? teams : mayOpen(SCREENS[i.to as Screen], role, perms, BUILTIN_PERMS[role]));
  const base = (ROLE_NAV[role] ?? []).filter(may);
  const list = [...base, ...OPENED.filter((o) => !base.some((b) => b.to === o.to) && may(o))];
  return [...list.filter((i) => i.to !== "/inbox"), ...list.filter((i) => i.to === "/inbox")];
}

export function useTheme() {
  // light is the default look; dark only when the user picks it on this device
  const [theme, setTheme] = useState<string>(() => localStorage.getItem("fs-theme") || "");
  useEffect(() => {
    if (theme) document.documentElement.setAttribute("data-theme", theme); else document.documentElement.removeAttribute("data-theme");
    localStorage.setItem("fs-theme", theme);
    window.dispatchEvent(new Event("fs-theme"));
  }, [theme]);
  const isDark = theme === "dark";
  return { isDark, toggle: () => setTheme(isDark ? "light" : "dark") };
}

export function LangSeg() {
  const { lang, setLang, t } = useI18n();
  return (
    <div className="seg" role="group" aria-label={t("language")}>
      <button aria-pressed={lang === "ar"} onClick={() => setLang("ar")}>ع</button>
      <button aria-pressed={lang === "en"} onClick={() => setLang("en")}>EN</button>
    </div>
  );
}

export function Tools() {
  const { t } = useI18n();
  const { isDark, toggle } = useTheme();
  return (
    <>
      <LangSeg />
      <button className="iconbtn" onClick={toggle} aria-label={t("theme")}><Icon name={isDark ? "sun" : "moon"} size={18} /></button>
    </>
  );
}

/** the account sheet: who is signed in, language, appearance, quick PIN, password, sign out and the build */
function AccountSheet({ onClose, onPin, onPassword }: { onClose: () => void; onPin: () => void; onPassword: () => void }) {
  const { t } = useI18n();
  const { staff, signOut, signOutAll } = useAuth();
  const { ask, node } = useConfirm(); const toastErr = useErrorToast();
  async function everywhere() {
    if (!(await ask(t("sh_signOutAllQ"), true))) return;
    const e = await signOutAll();
    if (e) toastErr(e);
  }
  const { isDark, toggle } = useTheme();
  return (
    <Modal title={t("ui_account")} onClose={onClose} dirty={false}>
      <div className="acct-sheet">
        <div className="acct-who">
          <div className="av">{(staff?.full_name ?? "?").slice(0, 2).toUpperCase()}</div>
          <div style={{ minWidth: 0 }}>
            <b className="whole-name" dir="auto">{staff?.full_name}</b>
            <span className="code">{staff ? t(`role_${staff.role}` as TKey) : ""}</span>
          </div>
        </div>
        <div className="acct-row"><span>{t("language")}</span><LangSeg /></div>
        <button className="acct-row" role="switch" aria-checked={isDark} onClick={toggle} data-testid="theme-toggle">
          <span><Icon name={isDark ? "sun" : "moon"} size={18} />{t("ui_darkMode")}</span><i className="switch" aria-hidden="true" />
        </button>
        <button className="acct-row" onClick={() => { onClose(); onPin(); }}><span><Icon name="key" size={18} />{t("pinTitle")}</span></button>
        <button className="acct-row" onClick={() => { onClose(); onPassword(); }} data-testid="my-password"><span><Icon name="key" size={18} />{t("sh_myPassword")}</span></button>
        <button className="acct-row danger" onClick={signOut} data-testid="sign-out"><span><Icon name="logout" size={18} />{t("signOut")}</span><small>{t("sh_thisDevice")}</small></button>
        <button className="acct-row danger" onClick={everywhere} data-testid="sign-out-all"><span><Icon name="logout" size={18} />{t("signOutAll")}</span></button>
        <span className="code acct-build" title={BUILD.built_at}>{t("ui_version")} · {buildLabel()}</span>
      </div>
      {node}
    </Modal>
  );
}

export function Shell({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  const { t } = useI18n();
  const { staff, signOut } = useAuth();
  const isAdmin = staff?.role === "admin";
  const can = useCan();
  // team leads reach their team when the admin lets leads manage members (migration 35)
  const tm = useTeamMembers(); const tset = useTeamSettings();
  const leads = !!tset.data?.leads && (tm.data ?? []).some((x) => x.staff_id === staff?.id && x.role === "lead" && !x.left_at);
  const access = useMyAccess();
  const items = isAdmin ? ADMIN : !staff ? TECH : navFor(staff.role, access.data?.perms ?? BUILTIN_PERMS[staff.role] ?? [], can("team.manage") || leads);
  const { data: dash } = useDashboard(null, isAdmin);
  const openIssues = isAdmin ? dash?.open_issues ?? 0 : 0;
  const loc = useLocation();
  const nav = useNavigate();
  const [more, setMore] = useState(false);
  const [pinOpen, setPinOpen] = useState(false);
  const [acct, setAcct] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);
  // the phone's bottom bar holds at most five places: four and "More" when a role has more screens than that
  const mobileMain = isAdmin ? ADMIN_MOBILE.map((to) => items.find((i) => i.to === to)!).filter(Boolean) : items.length <= 5 ? items : items.slice(0, 4);
  const moreItems = items.filter((i) => !mobileMain.includes(i));
  const disc = roleDiscipline(staff?.role);
  useEffect(() => {
    if (disc === "all") document.documentElement.removeAttribute("data-disc"); else document.documentElement.setAttribute("data-disc", disc);
  }, [disc]);
  /** render nav items with a section heading whenever the section changes */
  const withSections = (list: Item[], render: (i: Item) => ReactNode) => list.map((i, n) => (
    <Fragment key={i.to}>
      {i.sec && i.sec !== list[n - 1]?.sec && <p className="nav-sec">{t(i.sec)}</p>}
      {render(i)}
    </Fragment>
  ));
  const p = loc.pathname;
  // the most specific item that contains the current page is active
  const activeTo = items.map((i) => i.to)
    .filter((to) => p === to || (to === "/tech" ? p.startsWith("/tech/inspect") : !["/admin", "/m"].includes(to) && p.startsWith(`${to}/`)))
    .sort((a, b) => b.length - a.length)[0];
  const isActive = (to: string) => to === activeTo;
  const inboxOn = !!staff;
  const notes = useNotifications(inboxOn ? staff?.id : null);
  const unread = (notes.data ?? []).filter((n) => !n.read_at).length;

  useEffect(() => { document.title = `${title} · ${t("app")}`; }, [title, t]);

  return (
    <div className="app">
      <aside className="rail glass" aria-label={t("ui_menu")}>
        <div className="brand">
          <img className="brand-logo" src="./brand/talabat-mart.png" alt="talabat mart" />
          <span>{t("app")}</span>
          {staff && disc !== "all" && <span className="disc-chip" data-testid="disc-chip"><Icon name={DISC_ICON[disc]} size={14} />{t(DISC_LABEL[disc])}</span>}
        </div>
        <nav>
          {withSections(items, (i) => (
            <NavLink to={i.to} end={i.to === "/admin" || i.to === "/tech" || i.to === "/m"} className={() => `navi ${isActive(i.to) ? "active" : ""}`}>
              <Icon name={i.icon} /><span>{t(i.key)}</span>
              {i.key === "issues" && openIssues > 0 && <span className="cnt num">{openIssues}</span>}
              {i.key === "notifications" && unread > 0 && <span className="cnt num">{unread}</span>}
            </NavLink>
          ))}
        </nav>
        <div className="who" style={{ marginTop: "auto", display: "flex", alignItems: "center", gap: 10, padding: 12, borderRadius: 22 }}>
          <div className="av">{(staff?.full_name ?? "?").slice(0, 2).toUpperCase()}</div>
          <div style={{ minWidth: 0, flex: 1 }}>
            <b dir="auto" title={staff?.full_name} style={{ fontSize: 14, display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", textAlign: "match-parent" }}>{staff?.full_name}</b>
            <span className="code">{staff ? t(`role_${staff.role}` as TKey) : ""}</span>
          </div>
          <button className="iconbtn" onClick={signOut} aria-label={`${t("signOut")} (${t("sh_thisDevice")})`} title={`${t("signOut")} (${t("sh_thisDevice")})`}><Icon name="logout" size={18} /></button>
        </div>
        <span className="code" style={{ textAlign: "center", fontSize: 11 }} data-testid="build" title={BUILD.built_at}>{buildLabel()}</span>
      </aside>

      <main className="content">
        <header className="top">
          <div className="top-title">
            <h1>{title}</h1>
            {staff && disc !== "all" && <span className="disc-chip bn-only" data-testid="disc-chip-m"><Icon name={DISC_ICON[disc]} size={14} />{t(DISC_LABEL[disc])}</span>}
          </div>
          {actions && <div className="top-actions">{actions}</div>}
          <div className="top-icons">
            {inboxOn && (
              <button className="iconbtn" style={{ position: "relative" }} onClick={() => nav("/inbox")} data-testid="bell"
                aria-label={`${t("notifications")}${unread ? ` (${unread})` : ""}`} title={t("notifications")}>
                <Icon name="bell" size={18} />{unread > 0 && <span className="bell-dot num">{unread > 99 ? "99+" : unread}</span>}
              </button>
            )}
            <button className="iconbtn acct-btn" onClick={() => setAcct(true)} data-testid="account" aria-label={t("ui_account")} title={t("ui_account")}>
              <span className="av">{(staff?.full_name ?? "?").slice(0, 2).toUpperCase()}</span>
            </button>
          </div>
        </header>
        <OldDataBar />
        <OutboxBar />
        {children}
      </main>

      <nav className="bnav" aria-label={t("ui_menu")}>
        {mobileMain.map((i) => (
          <button key={i.to} className={isActive(i.to) ? "active" : ""} onClick={() => nav(i.to)} aria-current={isActive(i.to) ? "page" : undefined} aria-label={t(i.key)} title={t(i.key)}>
            <span className="bub"><Icon name={i.icon} size={22} /></span><span className="lbl" aria-hidden="true">{t(SHORT[i.key] ?? i.key)}</span>
            {i.key === "issues" && openIssues > 0 && <b className="cnt num">{openIssues}</b>}
            {i.key === "notifications" && unread > 0 && <b className="cnt num">{unread}</b>}
          </button>
        ))}
        {moreItems.length > 0 && (
          <button className={moreItems.some((i) => isActive(i.to)) ? "active" : ""} onClick={() => setMore(true)} aria-label={t("more")} title={t("more")} data-testid="bnav-more">
            <span className="bub"><Icon name="more" size={22} /></span><span className="lbl" aria-hidden="true">{t("more")}</span>
          </button>
        )}
      </nav>

      {acct && <AccountSheet onClose={() => setAcct(false)} onPin={() => setPinOpen(true)} onPassword={() => setPwOpen(true)} />}
      {pwOpen && <PasswordDialog onClose={() => setPwOpen(false)} />}
      {pinOpen && <PinDialog onClose={() => setPinOpen(false)} />}
      {more && (
        <Modal title={t("more")} onClose={() => setMore(false)} dirty={false}>
          <div style={{ display: "grid", gap: 4 }}>
            {withSections(moreItems, (i) => (
              <button className={`navi ${isActive(i.to) ? "active" : ""}`} onClick={() => { setMore(false); nav(i.to); }}>
                <Icon name={i.icon} /><span>{t(i.key)}</span>
              </button>
            ))}
          </div>
        </Modal>
      )}
    </div>
  );
}
