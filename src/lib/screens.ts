/* Which screens a person may open: one list for the route guards (App.tsx) and the menu (Shell.tsx), so a menu button
   never leads to a closed screen and an allowed screen is never hidden. */
import { MAINT_ROLES, type Role } from "./types";

/** Start page of each role. */
export function homeOf(role: Role | undefined) {
  return role === "admin" ? "/admin" : role === "technician" ? "/tech" : "/m";
}
/** the address is a start page (with or without filters): the phone's back button leaves the app from there */
export const isHomeHash = (hash: string) => ["", "#", "#/", "#/admin", "#/tech", "#/m"].includes(hash.split("?")[0]);

export interface ScreenRule { roles: readonly Role[]; perm?: readonly string[] }
/** built-in maintenance roles (a "custom" user gets these screens through permissions) */
const BUILTIN_MAINT = MAINT_ROLES.filter((r) => r !== "custom");
export const SCREENS = {
  "/tech": { roles: ["technician"] },
  "/tech/history": { roles: ["technician"] },
  "/my-issues": { roles: ["technician", ...MAINT_ROLES] },
  "/fire": { roles: ["technician", "branch_manager"], perm: ["faults.report"] },
  "/fire/new": { roles: ["technician", "branch_manager"], perm: ["faults.report"] },
  "/m": { roles: MAINT_ROLES },
  "/inbox": { roles: ["technician", ...MAINT_ROLES] },
  "/faults": { roles: BUILTIN_MAINT, perm: ["faults.view"] },
  "/faults/new": { roles: ["branch_manager"], perm: ["faults.report"] },
  "/equipment": { roles: BUILTIN_MAINT, perm: ["equipment.view", "equipment.history", "equipment.catalog", "equipment.register", "equipment.edit", "equipment.activate", "labels.print", "labels.templates"] },
  "/equipment-search": { roles: BUILTIN_MAINT, perm: ["equipment.view", "equipment.history"] },
  "/audits": { roles: BUILTIN_MAINT, perm: ["audits.view", "audits.perform"] },
  "/due": { roles: ["maintenance_manager"], perm: ["maintenance.view"] },
  "/performance": { roles: ["maintenance_manager"], perm: ["reports.performance"] },
  "/plans": { roles: [], perm: ["maintenance.plans"] },
  // "team.manage" holders and team leads of any role; each sees only the teams the database lets them read
  "/teams": { roles: ["technician", ...MAINT_ROLES] },
  "/admin/assets": { roles: [], perm: ["equipment.catalog", "equipment.register", "equipment.edit", "equipment.activate"] },
  "/admin/audit-templates": { roles: [], perm: ["audits.templates"] },
  "/admin/labels": { roles: [], perm: ["labels.print", "labels.templates"] },
} satisfies Record<string, ScreenRule>;
export type Screen = keyof typeof SCREENS;

/** Admin: always. A built-in role in `roles`: yes, unless the admin DENIED this user every permission in `perm` that the
    role has built in (DENY wins). Anyone else: only with one of the `perm` permissions given to them (roles / ALLOW from
    Settings → Users & access; a built-in role's own list does not open extra screens).
    perms: what the person has now; builtin: the role's own list. The database checks every read and write anyway. */
export function mayOpen(rule: ScreenRule, role: Role, perms: readonly string[], builtin: readonly string[] = []): boolean {
  if (role === "admin") return true;
  const need = rule.perm ?? [];
  if (!rule.roles.includes(role)) return need.some((p) => perms.includes(p) && (role === "custom" || !builtin.includes(p)));
  const own = need.filter((p) => builtin.includes(p));
  return !own.length || own.some((p) => perms.includes(p));
}
