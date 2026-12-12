import type { Role } from "./types";

/** The technical area a screen or a user belongs to. "all" = cross-discipline (admin, branch manager). */
export type Discipline = "all" | "fire" | "refrigeration" | "ac";

/** One shared brand for everybody; each discipline only changes the accent (see [data-disc] in index.css). */
export function roleDiscipline(role: Role | null | undefined): Discipline {
  if (role === "technician") return "fire";
  if (role === "refrigeration_tech") return "refrigeration";
  if (role === "ac_tech") return "ac";
  return "all";
}

export const DISC_ICON: Record<Discipline, string> = { all: "dashboard", fire: "flame", refrigeration: "fridge", ac: "ac" };
export const DISC_LABEL = { all: "disc_all", fire: "disc_fire", refrigeration: "disc_refrigeration", ac: "disc_ac" } as const;
