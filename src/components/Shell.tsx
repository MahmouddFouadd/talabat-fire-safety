import { Fragment, useEffect, useState, type ReactNode } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import { useI18n, type TKey } from "../lib/i18n";
import { BUILD, buildLabel } from "../lib/build";
import { useAuth } from "../lib/auth";
import { useDashboard } from "../lib/api";
import { useNotifications } from "../lib/maint";
import { Icon } from "./icons";
import { Modal } from "./ui";
import { PinDialog } from "./PinDialog";
import type { Role } from "../lib/types";
import { DISC_ICON, DISC_LABEL, roleDiscipline } from "../lib/discipline";
import { useTeamMembers, useTeamSettings } from "../lib/teams";
import { useCan } from "../lib/access";

type Item = { to: string; key: TKey; icon: string; sec?: TKey };
/** admin navigation, grouped by area so no single discipline owns the menu */
const ADMIN: Item[] = [
  { to: "/admin", key: "dashboard", icon: "dashboard", sec: "sec_general" },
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
  { to: "/equipment-search", key: "es_title", icon: "search", sec: "sec_cold" },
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
const SHORT: Partial<Record<TKey, TKey>> = { dashboard: "ui_home", issues: "ui_fireIssues", managerHome: "ui_home", w_maintDue: "ui_due", techPerformance: "ui_perf" };
/** the four admin items on the phone's bottom bar; everything else is under "More" */
const ADMIN_MOBILE = ["/admin", "/admin/stores", "/admin/issues", "/faults"];
const TECH: Item[] = [
  { to: "/tech", key: "myStores", icon: "myStores" },
  { to: "/my-issues", key: "fi_myIssues", icon: "issues" },
  { to: "/tech/history", key: "history", icon: "history" },
  { to: "/inbox", key: "notifications", icon: "bell" },
];
/** navigation of the maintenance roles; a "custom" user gets the screens of the permissions the admin gave them */
function maintNav(role: Role, can: (p: string) => boolean): Item[] {
  if (role === "custom") return ([
    { to: "/m", key: "ac_myWork", icon: "dashboard" },
    can("faults.report") && { to: "/faults/new", key: "reportFault", icon: "issues" },
    can("faults.view") && { to: "/faults", key: "ac_faults", icon: "wrench" },
    (can("equipment.view") || can("equipment.history")) && { to: "/equipment-search", key: "es_title", icon: "search" },
    (can("audits.view") || can("audits.perform")) && { to: "/audits", key: "checklistAudits", icon: "inspections" },
    can("maintenance.view") && { to: "/due", key: "w_maintDue", icon: "timeline" },
    can("reports.performance") && { to: "/performance", key: "techPerformance", icon: "reports" },
    { to: "/inbox", key: "notifications", icon: "bell" },
  ] as (Item | false)[]).filter((x): x is Item => !!x);
  if (role === "branch_manager") return [
    { to: "/m", key: "myBranch", icon: "stores" }, { to: "/faults/new", key: "reportFault", icon: "issues" },
    { to: "/faults", key: "myReports", icon: "report" }, { to: "/audits", key: "branchAudits", icon: "inspections" },
    { to: "/equipment-search", key: "es_title", icon: "search" }, { to: "/inbox", key: "notifications", icon: "bell" },
  ];
  if (role === "maintenance_manager") return [
    { to: "/m", key: "managerHome", icon: "dashboard" }, { to: "/faults", key: "fridgeFaults", icon: "wrench" },
    { to: "/audits", key: "checklistAudits", icon: "inspections" }, { to: "/due", key: "w_maintDue", icon: "timeline" },
    { to: "/equipment-search", key: "es_title", icon: "search" },
    { to: "/performance", key: "techPerformance", icon: "reports" }, { to: "/inbox", key: "notifications", icon: "bell" },
  ];
  if (role === "refrigeration_tech") return [
    { to: "/m", key: "myZone", icon: "fridge" }, { to: "/audits", key: "checklistAudits", icon: "inspections" }, { to: "/faults", key: "rfFaults", icon: "wrench" },
    { to: "/equipment-search", key: "es_title", icon: "search" }, { to: "/inbox", key: "notifications", icon: "bell" },
  ];
  return [{ to: "/m", key: "myZone", icon: "ac" }, { to: "/audits", key: "checklistAudits", icon: "inspections" }, { to: "/faults", key: "acFaults", icon: "wrench" },
    { to: "/equipment-search", key: "es_title", icon: "search" }, { to: "/inbox", key: "notifications", icon: "bell" }];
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

/** the account sheet: who is signed in, language, appearance, quick PIN, sign out and the build */
function AccountSheet({ onClose, onPin }: { onClose: () => void; onPin: () => void }) {
  const { t } = useI18n();
  const { staff, signOut } = useAuth();
  const { isDark, toggle } = useTheme();
  return (
    <Modal title={t("ui_account")} onClose={onClose}>
      <div className="acct-sheet">
        <div className="acct-who">
          <div className="av">{(staff?.full_name ?? "?").slice(0, 2).toUpperCase()}</div>
          <div style={{ minWidth: 0 }}>
            <b className="ellip">{staff?.full_name}</b>
            <span className="code">{staff ? t(`role_${staff.role}` as TKey) : ""}</span>
          </div>
        </div>
        <div className="acct-row"><span>{t("language")}</span><LangSeg /></div>
        <button className="acct-row" role="switch" aria-checked={isDark} onClick={toggle} data-testid="theme-toggle">
          <span><Icon name={isDark ? "sun" : "moon"} size={18} />{t("ui_darkMode")}</span><i className="switch" aria-hidden="true" />
        </button>
        <button className="acct-row" onClick={() => { onClose(); onPin(); }}><span><Icon name="key" size={18} />{t("pinTitle")}</span></button>
        <button className="acct-row danger" onClick={signOut} data-testid="sign-out"><span><Icon name="logout" size={18} />{t("signOut")}</span></button>
        <span className="code acct-build" title={BUILD.built_at}>{t("ui_version")} · {buildLabel()}</span>
      </div>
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
  // screens opened by permissions the admin gave (any role except the main admin, who has the full menu)
  const granted: Item[] = isAdmin || !staff ? [] : ([
    (can("equipment.register") || can("equipment.edit") || can("equipment.activate") || can("equipment.catalog")) && { to: "/admin/assets", key: "maintEquipment", icon: "fridge" },
    can("maintenance.plans") && { to: "/plans", key: "secPlans", icon: "timeline" },
    can("audits.templates") && { to: "/admin/audit-templates", key: "auditTemplates", icon: "audit" },
    (can("team.manage") || leads) && { to: "/teams", key: "tm_teams", icon: "staff" },
    can("labels.print") && { to: "/admin/labels", key: "labels", icon: "qr" },
  ] as (Item | false)[]).filter((x): x is Item => !!x);
  const base = isAdmin ? ADMIN : staff?.role === "technician" || !staff ? TECH : maintNav(staff.role, can);
  const items = [...base.filter((i) => i.to !== "/inbox"), ...granted.filter((g) => !base.some((b) => b.to === g.to)), ...base.filter((i) => i.to === "/inbox")];
  const { data: dash } = useDashboard(null, isAdmin);
  const openIssues = isAdmin ? dash?.open_issues ?? 0 : 0;
  const loc = useLocation();
  const nav = useNavigate();
  const [more, setMore] = useState(false);
  const [pinOpen, setPinOpen] = useState(false);
  const [acct, setAcct] = useState(false);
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
      <aside className="rail glass" aria-label="Main navigation">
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
            <b style={{ fontSize: 14, display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{staff?.full_name}</b>
            <span className="code">{staff ? t(`role_${staff.role}` as TKey) : ""}</span>
          </div>
          <button className="iconbtn" onClick={signOut} aria-label={t("signOut")} title={t("signOut")}><Icon name="logout" size={18} /></button>
        </div>
        <span className="code" style={{ textAlign: "center", fontSize: 11, opacity: .7 }} data-testid="build" title={BUILD.built_at}>{buildLabel()}</span>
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
        {children}
      </main>

      <nav className="bnav" aria-label="Main navigation">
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

      {acct && <AccountSheet onClose={() => setAcct(false)} onPin={() => setPinOpen(true)} />}
      {pinOpen && <PinDialog onClose={() => setPinOpen(false)} />}
      {more && (
        <Modal title={t("more")} onClose={() => setMore(false)}>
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
