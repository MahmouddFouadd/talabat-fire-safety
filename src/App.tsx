import { Component, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { HashRouter, Navigate, Route, Routes, useLocation, useParams } from "react-router-dom";
import { useAuth } from "./lib/auth";
import { useI18n } from "./lib/i18n";
import { Loading, useToast } from "./components/ui";
import { MAINT_ROLES } from "./lib/types";
import { BUILTIN_PERMS, useMyAccess } from "./lib/access";
import { SCREENS, homeOf, isHomeHash, mayOpen, type ScreenRule } from "./lib/screens";
import { assetIdFromQr } from "./lib/labelSpec";
import { OutboxProvider } from "./lib/outbox";
import Login from "./pages/Login";
import ChangePassword from "./pages/ChangePassword";

const Dashboard = lazy(() => import("./pages/admin/Dashboard"));
const Stores = lazy(() => import("./pages/admin/Stores"));
const Equipment = lazy(() => import("./pages/admin/Equipment"));
const Issues = lazy(() => import("./pages/admin/Issues"));
const Inspections = lazy(() => import("./pages/admin/Inspections"));
const Reports = lazy(() => import("./pages/admin/Reports"));
const Zones = lazy(() => import("./pages/admin/Zones"));
const Staff = lazy(() => import("./pages/admin/Staff"));
const Settings = lazy(() => import("./pages/admin/Settings"));
const Audit = lazy(() => import("./pages/admin/Audit"));
const Assets = lazy(() => import("./pages/admin/Assets"));
const Weekly = lazy(() => import("./pages/admin/Weekly"));
const Performance = lazy(() => import("./pages/admin/Performance"));
const Teams = lazy(() => import("./pages/admin/Teams"));
const Due = lazy(() => import("./pages/admin/Due"));
const Labels = lazy(() => import("./pages/admin/Labels"));
const NotificationMonitor = lazy(() => import("./pages/admin/Notifications"));
const BranchPage = lazy(() => import("./pages/admin/Places").then((m) => ({ default: m.BranchPage })));
const ZonePage = lazy(() => import("./pages/admin/Places").then((m) => ({ default: m.ZonePage })));
const MaintHome = lazy(() => import("./pages/maint/Home"));
const ReportFault = lazy(() => import("./pages/maint/ReportFault"));
const Faults = lazy(() => import("./pages/maint/Faults"));
const FaultPage = lazy(() => import("./pages/maint/Faults").then((m) => ({ default: m.FaultPage })));
const AssetHistory = lazy(() => import("./pages/maint/AssetHistory"));
const EquipmentSearch = lazy(() => import("./pages/maint/EquipmentSearch"));
const Inbox = lazy(() => import("./pages/maint/Inbox"));
const Service = lazy(() => import("./pages/maint/Service"));
const AuditList = lazy(() => import("./pages/audits/Audits"));
const AuditNew = lazy(() => import("./pages/audits/Audits").then((m) => ({ default: m.AuditNew })));
const AuditPage = lazy(() => import("./pages/audits/Audits").then((m) => ({ default: m.AuditPage })));
const AuditTemplates = lazy(() => import("./pages/admin/AuditTemplates"));
const MaintenanceSettings = lazy(() => import("./pages/admin/MaintenanceSettings"));
const PlansPage = lazy(() => import("./pages/admin/MaintenanceSettings").then((m) => ({ default: m.PlansPage })));
const Access = lazy(() => import("./pages/admin/Access"));
const MyStores = lazy(() => import("./pages/tech/MyStores"));
const Inspect = lazy(() => import("./pages/tech/Inspect"));
const FireIssues = lazy(() => import("./pages/maint/FireIssues"));
const FireReport = lazy(() => import("./pages/maint/FireReport"));
const MyIssues = lazy(() => import("./pages/tech/MyIssues"));

/** Route guard: the rule is explained in lib/screens.ts */
function Only({ roles, perm, children }: ScreenRule & { children: ReactNode }) {
  const { staff } = useAuth();
  const access = useMyAccess();
  if (!staff) return <Navigate to={homeOf(undefined)} replace />;
  if (staff.role !== "admin" && perm?.length && access.isLoading) return <Loading />;
  const builtin = BUILTIN_PERMS[staff.role] ?? [];
  return mayOpen({ roles, perm }, staff.role, access.data?.perms ?? builtin, builtin) ? <>{children}</> : <NotAllowed home={homeOf(staff.role)} />;
}
/** back to the start page, saying why (silent only when the address was another role's start page, e.g. the previous user's) */
function NotAllowed({ home }: { home: string }) {
  const { t } = useI18n(); const toast = useToast();
  const said = useRef(isHomeHash(`#${useLocation().pathname}`));
  useEffect(() => { if (!said.current) { said.current = true; toast(t("sh_notAllowed")); } }, []);
  return <Navigate to={home} replace />;
}
/** #/u/<unit id> → the unit page (sign-in and permissions apply there); anything else → home */
function UnitLink() {
  const { id } = useParams(); const unit = assetIdFromQr(id ?? "");
  return <Navigate to={unit ? `/asset/${unit}` : "/"} replace />;
}
const AdminOnly = ({ children }: { children: ReactNode }) => <Only roles={["admin"]}>{children}</Only>;
const FireOnly = ({ children }: { children: ReactNode }) => <Only roles={["admin", "technician"]}>{children}</Only>;
const MaintOnly = ({ children }: { children: ReactNode }) => <Only roles={MAINT_ROLES}>{children}</Only>;
const FridgeFaults = ({ children }: { children: ReactNode }) => <Only {...SCREENS["/faults"]}>{children}</Only>;

/** a new form per branch: changing the address from one branch to another must not carry the first one's counts over */
function InspectRoute() { const { code } = useParams(); return <Inspect key={code} />; }

/** signed in but the server did not answer: say so and retry (also by itself when the internet is back) */
function StartFailed() {
  const { t } = useI18n(); const { retryStart, signOut } = useAuth(); const [busy, setBusy] = useState(false);
  return (
    <div className="center" role="alert" style={{ padding: 24, textAlign: "center" }} data-testid="start-failed">
      <h1 style={{ fontSize: 20, margin: 0 }}>{t("startFailedTitle")}</h1>
      <p className="muted" style={{ margin: 0, maxWidth: 420 }}>{t("startFailedText")}</p>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "center" }}>
        <button className="btn pri" disabled={busy} onClick={async () => { setBusy(true); await retryStart(); setBusy(false); }}>{t("retry")}</button>
        <button className="btn" onClick={signOut}>{t("signOut")}</button>
      </div>
    </div>
  );
}

/** A page file that could not be downloaded (no internet, or a new version was published) used to leave a blank screen. */
class PageBoundary extends Component<{ children: ReactNode; path: string }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidUpdate(prev: { path: string }) { if (this.state.failed && prev.path !== this.props.path) this.setState({ failed: false }); }
  render() { return this.state.failed ? <PageFailed /> : this.props.children; }
}
const Pages = ({ children }: { children: ReactNode }) => <PageBoundary path={useLocation().pathname}>{children}</PageBoundary>;
function PageFailed() {
  const { t } = useI18n();
  return (
    <div className="center" role="alert" style={{ padding: 24, textAlign: "center" }} data-testid="page-failed">
      <h1 style={{ fontSize: 20, margin: 0 }}>{t("pageFailedTitle")}</h1>
      <p className="muted" style={{ margin: 0, maxWidth: 420 }}>{t("pageFailedText")}</p>
      <button className="btn pri" onClick={() => location.reload()}>{t("retry")}</button>
    </div>
  );
}

export default function App() {
  const { session, staff, loading, mustChangePassword, startFailed, offline } = useAuth();
  if (loading) return <Loading />;
  if (startFailed && !staff) return <StartFailed />;
  if ((!session && !offline) || !staff) return <Login />;
  if (mustChangePassword) return <ChangePassword />;
  const home = homeOf(staff.role);
  return (
    // HashRouter works the same on static hosting, in the installed PWA and inside the Android app.
    <OutboxProvider><HashRouter>
      <Pages><Suspense fallback={<Loading />}>
        <Routes>
          <Route path="/admin" element={<AdminOnly><Dashboard /></AdminOnly>} />
          <Route path="/admin/stores" element={<AdminOnly><Stores /></AdminOnly>} />
          <Route path="/admin/equipment" element={<AdminOnly><Equipment /></AdminOnly>} />
          <Route path="/admin/issues" element={<AdminOnly><Issues /></AdminOnly>} />
          <Route path="/admin/inspections" element={<AdminOnly><Inspections /></AdminOnly>} />
          <Route path="/admin/reports" element={<AdminOnly><Reports /></AdminOnly>} />
          <Route path="/admin/zones" element={<AdminOnly><Zones /></AdminOnly>} />
          <Route path="/admin/staff" element={<AdminOnly><Staff /></AdminOnly>} />
          <Route path="/admin/settings" element={<AdminOnly><Settings /></AdminOnly>} />
          <Route path="/admin/audit" element={<AdminOnly><Audit /></AdminOnly>} />
          <Route path="/admin/assets" element={<Only {...SCREENS["/admin/assets"]}><Assets /></Only>} />
          <Route path="/admin/weekly" element={<AdminOnly><Weekly /></AdminOnly>} />
          <Route path="/admin/performance" element={<AdminOnly><Performance /></AdminOnly>} />
          {/* teams: the admin, "team.manage" holders and team leads; each sees only the teams the database lets them read */}
          <Route path="/teams" element={<Only {...SCREENS["/teams"]}><Teams /></Only>} />
          <Route path="/admin/due" element={<AdminOnly><Due /></AdminOnly>} />
          <Route path="/admin/labels" element={<Only {...SCREENS["/admin/labels"]}><Labels /></Only>} />
          {/* the permanent QR address opened inside the app (e.g. a link pasted into the app): same unit page */}
          <Route path="/u/:id" element={<UnitLink />} />
          <Route path="/admin/notifications" element={<AdminOnly><NotificationMonitor /></AdminOnly>} />
          <Route path="/admin/branch/:code" element={<AdminOnly><BranchPage /></AdminOnly>} />
          <Route path="/admin/zone/:id" element={<AdminOnly><ZonePage /></AdminOnly>} />
          <Route path="/tech" element={<FireOnly><MyStores /></FireOnly>} />
          <Route path="/tech/history" element={<FireOnly><Inspections techMode /></FireOnly>} />
          <Route path="/tech/inspect/:code" element={<FireOnly><InspectRoute /></FireOnly>} />
          {/* fire issues the admin assigned to this person (any role can be the assignee); the database returns only their own */}
          <Route path="/my-issues" element={<Only {...SCREENS["/my-issues"]}><MyIssues /></Only>} />
          <Route path="/m" element={<MaintOnly><MaintHome /></MaintOnly>} />
          <Route path="/faults" element={<FridgeFaults><Faults /></FridgeFaults>} />
          <Route path="/fire" element={<Only {...SCREENS["/fire"]}><FireIssues /></Only>} />
          <Route path="/fire/new" element={<Only {...SCREENS["/fire/new"]}><FireReport /></Only>} />
          <Route path="/faults/new" element={<Only {...SCREENS["/faults/new"]}><ReportFault /></Only>} />
          <Route path="/faults/:id" element={<FridgeFaults><FaultPage /></FridgeFaults>} />
          <Route path="/equipment" element={<Only {...SCREENS["/equipment"]}><EquipmentSearch /></Only>} />
          <Route path="/equipment-search" element={<Only {...SCREENS["/equipment-search"]}><EquipmentSearch /></Only>} />
          <Route path="/asset/:id" element={<Only {...SCREENS["/equipment-search"]}><AssetHistory /></Only>} />
          <Route path="/service/:id" element={<Only roles={["admin", "refrigeration_tech", "ac_tech"]} perm={["maintenance.perform", "audits.perform"]}><Service /></Only>} />
          <Route path="/audits" element={<Only {...SCREENS["/audits"]}><AuditList /></Only>} />
          <Route path="/audits/new" element={<Only roles={["admin", "refrigeration_tech", "ac_tech"]} perm={["audits.perform"]}><AuditNew /></Only>} />
          <Route path="/audits/:id" element={<Only {...SCREENS["/audits"]}><AuditPage /></Only>} />
          <Route path="/admin/audit-templates" element={<Only {...SCREENS["/admin/audit-templates"]}><AuditTemplates /></Only>} />
          <Route path="/plans" element={<Only {...SCREENS["/plans"]}><PlansPage /></Only>} />
          <Route path="/admin/maintenance-settings" element={<AdminOnly><MaintenanceSettings /></AdminOnly>} />
          <Route path="/admin/access" element={<AdminOnly><Access /></AdminOnly>} />
          <Route path="/due" element={<Only {...SCREENS["/due"]}><Due /></Only>} />
          <Route path="/performance" element={<Only {...SCREENS["/performance"]}><Performance /></Only>} />
          <Route path="/inbox" element={<Only {...SCREENS["/inbox"]}><Inbox /></Only>} />
          <Route path="*" element={<Navigate to={home} replace />} />
        </Routes>
      </Suspense></Pages>
    </HashRouter></OutboxProvider>
  );
}
