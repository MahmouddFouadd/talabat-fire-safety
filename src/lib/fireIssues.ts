/* Fire issues assigned to the signed-in person (migration 39). Admins use the full list in pages/admin/Issues. */
import { useMutation, useQuery } from "@tanstack/react-query";
import { useInvalidate } from "./api";
import { supabase } from "./supabase";
import type { IssueStatus, Priority } from "./types";

export interface MyIssue {
  id: string; issue_code: string; store_code: string; store_name: string; equipment: string; description: string; priority: Priority; status: IssueStatus;
  created_at: string; resolved_at: string | null; resolution_notes: string | null;
  events: { id: number; from_status: IssueStatus | null; to_status: IssueStatus; note: string | null; at: string; by: string | null }[];
}

/** null = the database update is not applied yet */
export const useMyIssues = (enabled = true) => useQuery({
  queryKey: ["my-issues"], enabled,
  queryFn: async () => {
    const { data, error } = await supabase.rpc("my_fire_issues");
    if (error) { if (["PGRST202", "42883"].includes(error.code)) return null; throw error; }
    return data as MyIssue[];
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
