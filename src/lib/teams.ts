/* Teams (migration 35): a scope dimension, never a permission. Writes only through RPCs with a reason. */
import { useMutation, useQuery } from "@tanstack/react-query";
import { supabase } from "./supabase";
import { useInvalidate } from "./api";

async function q<T>(p: PromiseLike<{ data: unknown; error: unknown }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw error;
  return data as T;
}
const missing = (e: unknown) => ["PGRST202", "42883", "PGRST205", "42P01"].includes(String((e as { code?: string } | null)?.code ?? ""));

export interface Team { id: string; name: string; department: string; active: boolean; updated_at: string }
export { membershipOverlaps } from "./membership";
export interface TeamMember { id: number; team_id: string; staff_id: string; role: "member" | "lead"; joined_at: string; left_at: string | null; reason: string; remove_reason: string | null }

/** Teams the user may read (RLS); empty before migration 35. */
export const useTeams = () => useQuery({
  queryKey: ["teams"],
  queryFn: async () => { try { return await q<Team[]>(supabase.from("teams").select("*").order("department").order("name")); } catch (e) { if (missing(e)) return [] as Team[]; throw e; } },
});
/** Membership rows (current and past), readable per RLS. */
export const useTeamMembers = () => useQuery({
  queryKey: ["team-members"],
  queryFn: async () => { try { return await q<TeamMember[]>(supabase.from("team_members").select("*").order("joined_at")); } catch (e) { if (missing(e)) return [] as TeamMember[]; throw e; } },
});
export interface TeamPeople { people: Record<string, { name: string; role: string; active: boolean }>; candidates: Record<string, string[]> }
/** Names of the people in the teams the user may read, and whom they may add to each (migration 39); null before it. */
export const useTeamPeople = () => useQuery({
  queryKey: ["team-people"],
  queryFn: async () => { try { return await q<TeamPeople>(supabase.rpc("team_people")); } catch (e) { if (missing(e)) return null; throw e; } },
});
export const useTeamSettings = () => useQuery({
  queryKey: ["team-settings"],
  queryFn: async () => {
    try { const r = await q<{ leads_manage_members: boolean }[]>(supabase.from("team_settings").select("leads_manage_members")); return { leads: r[0]?.leads_manage_members ?? false, saved: true }; }
    catch (e) { if (missing(e)) return { leads: false, saved: false }; throw e; }
  },
});
export function useTeamMutations() {
  const inv = useInvalidate();
  const done = () => inv("teams", "team-members", "team-people");
  return {
    save: useMutation({ mutationFn: (p: { id?: string; name: string; department: string; active?: boolean; reason: string }) => q<string>(supabase.rpc("save_team", { p })), onSuccess: done }),
    add: useMutation({ mutationFn: (p: { team_id: string; staff_id: string; role: "member" | "lead"; reason: string }) => q<number>(supabase.rpc("add_team_member", { p })), onSuccess: done }),
    remove: useMutation({ mutationFn: (p: { team_id: string; staff_id: string; reason: string }) => q<null>(supabase.rpc("remove_team_member", { p })), onSuccess: done }),
    leads: useMutation({
      mutationFn: async (on: boolean) => { await q(supabase.from("team_settings").update({ leads_manage_members: on }).eq("id", true)); },
      onSuccess: () => inv("team-settings", "team-people"),
    }),
  };
}
