import type { USERS } from "./mock";
/** every declared route pattern, opened as a role allowed to use it (fixture data, never Production) */
export const ROUTES: [keyof typeof USERS, string][] = [
  ["admin", "/admin"], ["admin", "/admin/stores"], ["admin", "/admin/equipment"], ["admin", "/admin/issues"], ["admin", "/admin/inspections"],
  ["admin", "/admin/reports"], ["admin", "/admin/zones"], ["admin", "/admin/staff"], ["admin", "/admin/settings"], ["admin", "/admin/audit"],
  ["admin", "/admin/assets"], ["admin", "/admin/weekly"], ["admin", "/admin/performance"], ["admin", "/teams"], ["admin", "/admin/due"],
  ["admin", "/admin/labels"], ["admin", "/admin/notifications"], ["admin", "/admin/branch/DS5"],
  ["admin", "/admin/zone/716574a7-a41d-48c0-8de4-a7515c5f4ccc"], ["admin", "/admin/audit-templates"], ["admin", "/admin/maintenance-settings"],
  ["admin", "/admin/access"], ["admin", "/plans"], ["admin", "/due"], ["admin", "/performance"],
  ["admin", "/asset/a0000004-0000-4000-8000-000000000000"], ["admin", "/service/a0000004-0000-4000-8000-000000000000"],
  ["admin", "/audits"], ["admin", "/audits/new"], ["admin", "/audits/ca000001-0000-4000-8000-000000000000"],
  ["tech", "/tech"], ["tech", "/tech/history"], ["tech", "/tech/inspect/DS4"], ["tech", "/inbox"], ["tech", "/my-issues"],
  ["rf", "/m"], ["rf", "/faults"], ["rf", "/faults/f00000e1-0000-4000-8000-000000000000"], ["bm", "/faults/new"],
  ["bm", "/fire"], ["bm", "/fire/new"], ["tech", "/fire"], ["tech", "/fire/new"], ["admin", "/fire/new"],
];
/** the home and main screens of every other role, for the layout checks */
export const ROLE_SCREENS: [keyof typeof USERS, string][] = [
  ["bm", "/m"], ["bm", "/faults"], ["bm", "/audits"], ["bm", "/equipment-search"], ["bm", "/inbox"], ["tech", "/fire?store=DS5"], ["tech", "/fire/new?store=DS5"],
  ["mm", "/m"], ["mm", "/faults"], ["mm", "/due"], ["mm", "/performance"],
  ["ac", "/m"], ["ac", "/faults"], ["el", "/m"], ["el", "/faults"], ["el", "/faults/f00000e1-0000-4000-8000-000000000000"],
  ["admin", "/equipment-search?store=DS5"], ["admin", "/faults"], ["admin", "/inbox"],
];
