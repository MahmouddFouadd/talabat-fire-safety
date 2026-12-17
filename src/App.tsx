import { lazy, Suspense, type ReactNode } from "react";
import { HashRouter, Navigate, Route, Routes } from "react-router-dom";
import { useAuth } from "./lib/auth";
import { Loading } from "./components/ui";
import { MAINT_ROLES, type Role } from "./lib/types";
import { useCan } from "./lib/access";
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
const Inbox = lazy(() => import("./pages/maint/Inbox"));
const Service = lazy(() => import("./pages/maint/Service"));
const AuditList = lazy(() => import("./pages/audits/Audits"));
const AuditNew = lazy(() => import("./pages/audits/Audits").then((m) => ({ default: m.AuditNew })));
const AuditPage = lazy(() => import("./pages/audits/Audits").then((m) => ({ default: m.AuditPage })));
const AuditTemplates = lazy(() => import("./pages/admin/AuditTemplates"));
const MaintenanceSettings = lazy(() => import("./pages/admin/MaintenanceSettings"));
const Access = lazy(() => import("./pages/admin/Access"));
const MyStores = lazy(() => import("./pages/tech/MyStores"));
const Inspect = lazy(() => import("./pages/tech/Inspect"));

/** Start page of each role. */
export function homeOf(role: Role | undefined) {
  return role === "admin" ? "/admin" : role === "technician" ? "/tech" : "/m";
}
/** Route guard: a built-in role in `roles`, or a permission in `perm` given by the admin (Settings → Users & access).
    Anyone else is sent to their own start page; the database enforces access anyway. */
function Only({ roles, perm, children }: { roles: Role[]; perm?: string; children: ReactNode }) {
  const { staff } = useAuth();
  const can = useCan();
  if (staff && roles.includes(staff.role)) return <>{children}</>;
  if (perm && can.loading) return <Loading />;
  return staff && perm && can(perm) ? <>{children}</> : <Navigate to={homeOf(staff?.role)} replace />;
}
const AdminOnly = ({ children }: { children: ReactNode }) => <Only roles={["admin"]}>{children}</Only>;
const FireOnly = ({ children }: { children: ReactNode }) => <Only roles={["admin", "technician"]}>{children}</Only>;
const MaintOnly = ({ children }: { children: ReactNode }) => <Only roles={MAINT_ROLES}>{children}</Only>;
const FridgeFaults = ({ children }: { children: ReactNode }) => <Only roles={["admin", "branch_manager", "refrigeration_tech", "ac_tech", "maintenance_manager"]} perm="faults.view">{children}</Only>;
const MaintOrAdmin = ({ children }: { children: ReactNode }) => <Only roles={["admin", ...MAINT_ROLES]}>{children}</Only>;

export default function App() {
  const { session, staff, loading, mustChangePassword } = useAuth();
  if (loading) return <Loading />;
  if (!session || !staff) return <Login />;
  if (mustChangePassword) return <ChangePassword />;
  const home = homeOf(staff.role);
  return (
    // HashRouter works the same on static hosting, in the installed PWA and inside the Android app.
    <HashRouter>
      <Suspense fallback={<Loading />}>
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
          <Route path="/admin/assets" element={<AdminOnly><Assets /></AdminOnly>} />
          <Route path="/admin/weekly" element={<AdminOnly><Weekly /></AdminOnly>} />
          <Route path="/admin/performance" element={<AdminOnly><Performance /></AdminOnly>} />
          <Route path="/admin/due" element={<AdminOnly><Due /></AdminOnly>} />
          <Route path="/admin/labels" element={<AdminOnly><Labels /></AdminOnly>} />
          <Route path="/admin/notifications" element={<AdminOnly><NotificationMonitor /></AdminOnly>} />
          <Route path="/admin/branch/:code" element={<AdminOnly><BranchPage /></AdminOnly>} />
          <Route path="/admin/zone/:id" element={<AdminOnly><ZonePage /></AdminOnly>} />
          <Route path="/tech" element={<FireOnly><MyStores /></FireOnly>} />
          <Route path="/tech/history" element={<FireOnly><Inspections techMode /></FireOnly>} />
          <Route path="/tech/inspect/:code" element={<FireOnly><Inspect /></FireOnly>} />
          <Route path="/m" element={<MaintOnly><MaintHome /></MaintOnly>} />
          <Route path="/faults" element={<FridgeFaults><Faults /></FridgeFaults>} />
          <Route path="/faults/new" element={<Only roles={["branch_manager"]} perm="faults.report"><ReportFault /></Only>} />
          <Route path="/faults/:id" element={<FridgeFaults><FaultPage /></FridgeFaults>} />
          <Route path="/asset/:id" element={<MaintOrAdmin><AssetHistory /></MaintOrAdmin>} />
          <Route path="/service/:id" element={<Only roles={["admin", "refrigeration_tech", "ac_tech"]} perm="maintenance.perform"><Service /></Only>} />
          <Route path="/audits" element={<MaintOrAdmin><AuditList /></MaintOrAdmin>} />
          <Route path="/audits/new" element={<Only roles={["admin", "refrigeration_tech", "ac_tech"]} perm="audits.perform"><AuditNew /></Only>} />
          <Route path="/audits/:id" element={<MaintOrAdmin><AuditPage /></MaintOrAdmin>} />
          <Route path="/admin/audit-templates" element={<AdminOnly><AuditTemplates /></AdminOnly>} />
          <Route path="/admin/maintenance-settings" element={<AdminOnly><MaintenanceSettings /></AdminOnly>} />
          <Route path="/admin/access" element={<AdminOnly><Access /></AdminOnly>} />
          <Route path="/due" element={<Only roles={["admin", "maintenance_manager"]} perm="maintenance.view"><Due /></Only>} />
          <Route path="/performance" element={<Only roles={["admin", "maintenance_manager"]} perm="reports.performance"><Performance /></Only>} />
          <Route path="/inbox" element={<Only roles={["admin", "technician", ...MAINT_ROLES]}><Inbox /></Only>} />
          <Route path="*" element={<Navigate to={home} replace />} />
        </Routes>
      </Suspense>
    </HashRouter>
  );
}
