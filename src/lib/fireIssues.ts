/* Fire issues assigned to the signed-in person (migration 39). Admins use the full list in pages/admin/Issues. */
import { useQuery } from "@tanstack/react-query";
import { type IssueFilter } from "./api";
import { supabase } from "./supabase";
import type { Issue, IssueStatus, Priority } from "./types";

export interface IssuePhoto { path: string; slot: "report" | "repair" }
export interface MyIssue {
  id: string; issue_code: string; store_code: string; store_name: string; equipment: string; description: string; priority: Priority; status: IssueStatus;
  created_at: string; resolved_at: string | null; resolution_notes: string | null;
  /** migration 44; undefined before it */
  photos?: IssuePhoto[]; seen_count?: number; last_seen_at?: string | null; reporter?: string | null; assignee?: string | null;
  events: { id: number; from_status: IssueStatus | null; to_status: IssueStatus; note: string | null; at: string; by: string | null }[];
}

/** Number of issues in each state for the chosen zone, branch, equipment and priority (the state itself is not applied). */
export const useIssueCounts = ({ priority, zone, store, equipment }: Omit<IssueFilter, "page" | "status">) => useQuery({
  queryKey: ["issues", "counts", { priority, zone, store, equipment }],
  queryFn: async () => {
    const groups = { open: ["open"], assigned: ["assigned"], in_progress: ["in_progress"], done: ["resolved", "closed"] };
    const counts = await Promise.all(Object.entries(groups).map(async ([k, states]) => {
      let b = supabase.from("issues").select("id, stores!inner(zone_id)", { count: "exact" }).in("status", states).limit(1);
      if (priority) b = b.eq("priority", priority);
      if (zone) b = b.eq("stores.zone_id", zone);
      if (store) b = b.eq("store_code", store);
      if (equipment) b = b.eq("equipment", equipment);
      const { error, count } = await b;
      if (error) throw error;
      return [k, count] as const;
    }));
    return Object.fromEntries(counts) as Record<keyof typeof groups, number | null>;
  },
});
/** One branch: its equipment codes, its open fire issues and those finished in the last 30 days (migration 44). null = the update is not applied yet */
export interface FireBranch { equipment: string[]; issues: MyIssue[] }
export const isOpen = (i: { status: IssueStatus }) => !["resolved", "closed"].includes(i.status);
export const useFireBranch = (store: string | null | undefined) => useQuery({
  queryKey: ["fire-branch", store], enabled: !!store,
  queryFn: async () => {
    const { data, error } = await supabase.rpc("fire_branch", { p_store: store });
    if (error) { if (["PGRST202", "42883"].includes(error.code)) return null; throw error; }
    return data as FireBranch;
  },
});
/** photos of these issues, by issue; none when the update is not applied yet */
export const useIssuePhotos = (ids: string[]) => useQuery({
  queryKey: ["issues", "photos", ids], enabled: ids.length > 0,
  queryFn: async () => {
    const { data, error } = await supabase.from("issue_photos").select("issue_id, path, slot").in("issue_id", ids).order("created_at").order("id");
    if (error) { if (["PGRST205", "42P01"].includes(error.code)) return {}; throw error; }
    const out: Record<string, IssuePhoto[]> = {};
    for (const p of data as (IssuePhoto & { issue_id: string })[]) (out[p.issue_id] ??= []).push(p);
    return out;
  },
});
/** null = the database update is not applied yet */
export const useMyIssues = (enabled = true) => useQuery({
  queryKey: ["my-issues"], enabled,
  queryFn: async () => {
    const { data, error } = await supabase.rpc("my_fire_issues");
    if (error) { if (["PGRST202", "42883"].includes(error.code)) return null; throw error; }
    return data as MyIssue[];
  },
});
/** Who the admin can give a fire issue to: admins and fire technicians, the ones who cover the branch first (migration 42; before it, the same people without the mark) */
export interface IssueAssignee { staff_id: string; full_name: string; role: string; covers: boolean }
export const useIssueAssignees = (issue: string, enabled: boolean) => useQuery({
  enabled, queryKey: ["issue-assignees", issue],
  queryFn: async (): Promise<IssueAssignee[]> => {
    const { data, error } = await supabase.rpc("issue_assignees", { p_issue: issue });
    if (!error) return data as IssueAssignee[];
    if (!["PGRST202", "42883"].includes(error.code)) throw error;
    const s = await supabase.from("staff").select("id, full_name, role").eq("active", true).in("role", ["admin", "technician"]).order("full_name");
    if (s.error) throw s.error;
    return s.data.map((x) => ({ staff_id: x.id, full_name: x.full_name, role: x.role, covers: false }));
  },
});
/** One issue to read only: a technician sees the issues of the branches they cover, also when assigned to someone else. */
export const useIssue = (id: string | null) => useQuery({
  queryKey: ["issues", "one", id], enabled: !!id,
  queryFn: async () => {
    const { data, error } = await supabase.from("issues").select("*").eq("id", id!).single();
    if (error) throw error;
    return data as Issue;
  },
});
