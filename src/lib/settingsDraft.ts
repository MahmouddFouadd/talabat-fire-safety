import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { rpc, useSettings } from "./api";
import { errorCode } from "./errors";

/** Unsaved changes of one settings card. Only what the person changed is kept apart from the saved values, so saving another
    card (which reloads the settings) loses nothing. A save sends only the changed keys, each with the value it had when the
    edit began: if someone else changed it meanwhile the server refuses, and the card then shows their value. */
export function useSettingsDraft(keys: readonly string[]) {
  const { data } = useSettings(); const qc = useQueryClient();
  const [edits, setEdits] = useState<Record<string, { from: unknown; to: unknown }>>({});
  const values = Object.fromEntries(Object.entries(edits).map(([k, e]) => [k, e.to]));
  const changed = keys.filter((k) => k in edits && String(edits[k].to) !== String(edits[k].from ?? ""));
  const set = (k: string, v: unknown) => setEdits((m) => ({ ...m, [k]: { from: k in m ? m[k].from : data?.[k] ?? null, to: v } }));
  const save = async (clean: (k: string, v: unknown) => unknown = (_, v) => v) => {
    const sent = edits; const rows = changed.map((key) => ({ key, from: sent[key].from, to: clean(key, sent[key].to) }));
    try { if (rows.length) await rpc("save_settings", { p_changes: rows }); } catch (e) {
      if (errorCode(e) === "SETTING_CHANGED") { 
        await qc.refetchQueries({ queryKey: ["settings"] }); const now = qc.getQueryData<Record<string, unknown>>(["settings"]) ?? {};
        // only what somebody else changed is dropped: the rest was typed here and is still wanted
        setEdits((m) => Object.fromEntries(Object.entries(m).filter(([k, e]) => String(e.from ?? "") === String(now[k] ?? ""))));
      }
      throw e;
    }
    // the saved values show at once, and anything typed while saving stays
    qc.setQueryData<Record<string, unknown>>(["settings"], (old) => ({ ...old, ...Object.fromEntries(rows.map((r) => [r.key, r.to])) }));
    setEdits((m) => Object.fromEntries(Object.entries(m).filter(([k, e]) => e.to !== sent[k]?.to)
      .map(([k, e]) => { const r = rows.find((x) => x.key === k); return [k, r ? { ...e, from: r.to } : e]; })));
  };
  return { f: { ...data, ...values } as Record<string, unknown>, set, changed, save, clear: () => setEdits({}) };
}
