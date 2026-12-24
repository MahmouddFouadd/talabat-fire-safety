/* Fire issues assigned to the signed-in person (migration 39). Admins use the full list in pages/admin/Issues. */
import { useMutation, useQuery } from "@tanstack/react-query";
import { useInvalidate, type IssueFilter } from "./api";
import { supabase } from "./supabase";
import type { Issue, IssueStatus, Priority } from "./types";

export interface MyIssue {
  id: string; issue_code: string; store_code: string; store_name: string; equipment: string; description: string; priority: Priority; status: IssueStatus;
  created_at: string; resolved_at: string | null; resolution_notes: string | null;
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
export function useWorkOnIssue() {
  const inv = useInvalidate();
  return useMutation({
    mutationFn: async (a: { id: string; status: "in_progress" | "resolved"; note: string }) => {
      const { error } = await supabase.rpc("work_on_issue", { p_issue: a.id, p_status: a.status, p_note: a.note.trim() || null });
      if (error) throw error;
    },
    onSuccess: () => inv("my-issues", "issues", "store-status"),
  });
}
