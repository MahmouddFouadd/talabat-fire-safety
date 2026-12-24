/* Zones of the fire-safety technicians (fire_staff_zones: one or more per person). staff.zone_id is the first one,
   which older versions of the app and the weekly report read; the database keeps its row in step (migration 25). */
import { useQuery } from "@tanstack/react-query";
import { supabase } from "./supabase";

export interface FireZone { zone_id: string; staff_id: string; active: boolean }
export const useFireZones = () => useQuery({
  queryKey: ["fire-zones"],
  queryFn: async () => { const { data, error } = await supabase.from("fire_staff_zones").select("zone_id,staff_id,active"); if (error) throw error; return data as FireZone[]; },
});

/** The zones a fire-safety technician really has. Without any row yet, the zone on their record. */
export function fireZonesOf(rows: FireZone[], s: { id: string; zone_id: string | null }): string[] {
  const mine = rows.filter((x) => x.staff_id === s.id);
  return mine.length ? mine.filter((x) => x.active).map((x) => x.zone_id) : s.zone_id ? [s.zone_id] : [];
}
/** The zone kept on the staff record: the old one while it is still picked. */
export const mainZone = (picked: string[], old: string | null | undefined) => (old && picked.includes(old) ? old : picked[0] ?? null);
