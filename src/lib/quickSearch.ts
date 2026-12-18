/* The dashboard's one-box equipment search: how the typed text is split into branch code and name / number. */
import type { SearchParams } from "./history";
/** a branch code as people type it: letters then digits, e.g. DS5, RA1, DS20 */
const CODE = /^[A-Za-z]{1,4}\d{1,4}$/;

/** One box for everything: "DS5" → that branch's units; "DS5 RE-3" or "RE-3 DS5" → that unit in that branch;
    anything else → name / number / serial / type. When the first reading finds nothing, the other is tried: a code-like word ("RE3") as a unit name, a name ("Lebanon") as a branch name. */
export function parseQuick(text: string): { primary: SearchParams; fallback: SearchParams | null } {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return { primary: {}, fallback: null };
  if (tokens.length === 1) return CODE.test(tokens[0]) ? { primary: { store: tokens[0] }, fallback: { q: tokens[0] } } : { primary: { q: tokens[0] }, fallback: { store: tokens[0] } };
  if (CODE.test(tokens[0])) return { primary: { store: tokens[0], q: tokens.slice(1).join(" ") }, fallback: { q: tokens.join(" ") } };
  const last = tokens[tokens.length - 1];
  if (CODE.test(last)) return { primary: { store: last, q: tokens.slice(0, -1).join(" ") }, fallback: { q: tokens.join(" ") } };
  return { primary: { q: tokens.join(" ") }, fallback: { store: tokens.join(" ") } };
}

