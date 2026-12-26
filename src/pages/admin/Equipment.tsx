import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Shell } from "../../components/Shell";
import { FilterBox } from "../../components/FilterBar";
import { Empty, Loaded, useConfirm, useErrorToast, useToast } from "../../components/ui";
import { EqIcon, useEq } from "../../components/EqIcon";
import { rpc, useInvalidate, useStoreEquipment, useStoreItems, useStores, useZones } from "../../lib/api";
import { errorCode } from "../../lib/errors";
import { BUILT, applyQty, badQty, changesOf, readQty, rebase, savedQty, setQty, type QtyEdits } from "../../lib/quantities";
import { useI18n } from "../../lib/i18n";
import { useAuth } from "../../lib/auth";
import { fill } from "../../lib/fill";

/* One grid for every store × every equipment type.
   Built-in quantities live in store_equipment, custom ones in store_items (0 = not at this store).
   The grid opens only when every list has loaded, and only edited cells are saved (see lib/quantities). */
type Moved = ReturnType<typeof rebase>["moved"];
/** Unsaved edits of the person who left the screen (link, back button, session end): they find them here when they return.
    Kept in memory only, with the numbers they saw, so an old edit is still checked by the server. */
let kept: { who: string; edits: QtyEdits } | null = null;

export default function Equipment() {
  const { t, nf, df, lang } = useI18n();
  const [sp, setSp] = useSearchParams();
  const stores = useStores(); const eq = useStoreEquipment(); const items = useStoreItems(); const zones = useZones(); const { types, name, query: typesQ } = useEq();
  const qc = useQueryClient(); const inv = useInvalidate(); const toast = useToast(); const toastErr = useErrorToast(); const confirm = useConfirm();
  // the search, the zone and the "missing base data" choice live in the URL, like every other filter, so a reload or "back" keeps them
  const q = sp.get("q") ?? ""; const zone = sp.get("zone") ?? ""; const missing = sp.get("missing") === "1";
  const setParam = (k: string, v: string) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); setSp(n, { replace: true }); };
  const setQ = (v: string) => setParam("q", v); const setZone = (v: string) => setParam("zone", v); const setMissing = (v: boolean) => setParam("missing", v ? "1" : "");
  const clearFilters = () => { const n = new URLSearchParams(sp); n.delete("q"); n.delete("zone"); n.delete("missing"); setSp(n, { replace: true }); };
  const who = useAuth().staff?.id ?? ""; const [restored, setRestored] = useState(() => kept?.who === who);
  const [edits, setEdits] = useState<QtyEdits>(() => (kept?.who === who ? kept.edits : {})); const [busy, setBusy] = useState(false); const [moved, setMoved] = useState<Moved>([]);
  const custom = types.filter((x) => (x.kind === "count" || x.kind === "check") && x.active);
  const cols = [...BUILT.map(([code]) => ({ code: code as string, icon: code as string, check: false })), ...custom.map((c) => ({ code: c.code, icon: c.icon ?? "box", check: c.kind === "check" }))];
  const [bulk, setBulk] = useState({ code: "", qty: 1 });
  const need = [stores, eq, items, typesQ]; const ready = need.every((x) => x.data !== undefined);

  const rows = useMemo(() => (stores.data ?? []).filter((s) => s.active && (!zone || (zone === "none" ? !s.zone_id : s.zone_id === zone))
    && (!q || `${s.name} ${s.store_code}`.toLowerCase().includes(q.toLowerCase()))
    && (!missing || !eq.data?.some((e) => e.store_code === s.store_code))), [stores.data, eq.data, q, zone, missing]);

  const saved = useMemo(() => savedQty(eq.data ?? [], items.data ?? []), [eq.data, items.data]);
  const value = (store: string, type: string) => edits[store]?.[type]?.to ?? saved(store, type) ?? 0;
  // not sent: an edit that is already the saved number (its answer was lost), or whose branch or type is gone from the screen
  const changes = changesOf(edits).filter((c) => c.to !== saved(c.store_code, c.type_code) && cols.some((x) => x.code === c.type_code) && stores.data?.some((s) => s.active && s.store_code === c.store_code));
  const dirty = new Set(changes.map((c) => c.store_code)); const dirtyCount = dirty.size;
  const hasInvalid = changes.some((c) => badQty(c.to));
  const setVal = (store: string, type: string, v: number) => setEdits((e) => setQty(e, saved, store, type, v));

  const hidden = [...dirty].filter((c) => !rows.some((s) => s.store_code === c));

  const leave = useRef(() => {});
  leave.current = () => { kept = Object.keys(edits).length ? { who, edits } : null; if (dirtyCount && !busy) toast(fill(t("org_eqLeft"), { n: nf(dirtyCount) })); };
  useEffect(() => () => leave.current(), []);
  // closing or reloading the page loses them: the browser asks first
  useEffect(() => {
    if (!dirtyCount) return;
    const stop = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", stop); return () => window.removeEventListener("beforeunload", stop);
  }, [dirtyCount]);
  async function undo() {
    if (await confirm.ask(fill(t("org_eqUndoConfirm"), { n: nf(dirtyCount) }), true)) { setEdits({}); setMoved([]); setRestored(false); }
  }

  function applyBulk() {
    if (!ready || !bulk.code || badQty(bulk.qty)) return;
    setEdits((e) => rows.reduce((n, s) => setQty(n, saved, s.store_code, bulk.code, bulk.qty), e));
  }

  async function saveAll() {
    if (!ready || hasInvalid || busy) return;
    const zeroed = changes.filter((c) => c.to === 0 && (c.from ?? 0) > 0);
    if (zeroed.length && !(await confirm.ask(`${t("qtyZeroConfirm")} ${zeroed.slice(0, 6).map((c) => `${c.store_code} ${name(c.type_code)} (${nf(c.from ?? 0)})`).join("، ")}${zeroed.length > 6 ? ` +${nf(zeroed.length - 6)}` : ""}`, true))) return;
    setBusy(true);
    try {
      await rpc("save_store_quantities", { p_changes: changes });
      const now = applyQty(eq.data ?? [], items.data ?? [], changes);
      qc.setQueryData(["store-equipment"], now.eq); qc.setQueryData(["store-items"], now.items);
      setEdits({}); setMoved([]); setRestored(false); kept = null;
      toast(`${t("saved")} (${nf(dirtyCount)})`, "ok");
      void inv("store-equipment", "store-items", "store-status", "dashboard");
    } catch (e) {
      toastErr(e);
      // nothing was written: keep what was typed, but on top of the numbers saved now
      if (errorCode(e) === "QTY_CHANGED") {
        const [a, b] = await Promise.all([eq.refetch(), items.refetch()]);
        if (a.isSuccess && b.isSuccess) { const r = rebase(edits, savedQty(a.data, b.data)); setEdits(r.edits); setMoved(r.moved); }
      } else void inv("store-equipment", "store-items", "stores", "equipment-types");   // the answer may have been lost after the save, or a branch or type is gone
    } finally { setBusy(false); }
  }

  // on a phone Save stays above the menu bar while the list is scrolled; exactly one of the two places shows
  const saveButtons = <>{dirtyCount > 0 && <button className="btn" disabled={busy} onClick={undo} data-testid="eq-undo">{t("org_eqUndo")}</button>}<button className="btn pri" disabled={!ready || !dirtyCount || hasInvalid || busy} onClick={saveAll}>{t("save")}{dirtyCount ? ` (${nf(dirtyCount)})` : ""}</button></>;
  return (
    <Shell title={t("equipment")} actions={<div className={`flow ${dirtyCount ? "desk-only" : ""}`}>{saveButtons}</div>}>
      {confirm.node}
      <p className="muted" style={{ marginTop: 0 }}>{t("eqHint")}</p>
      {moved.length > 0 && <div className="banner warn" role="alert" data-testid="qty-moved"><span>{t("qtyMoved")} {moved.map((m) => `${m.store_code} ${name(m.type_code)}: ${nf(m.was ?? 0)} ← ${nf(m.from ?? 0)}`).join("، ")}</span></div>}
      {restored && dirtyCount > 0 && <div className="banner warn" role="status" data-testid="eq-restored"><span>{t("org_eqRestored")}</span></div>}
      <div className="filters">
        <input className="input" placeholder={t("search")} value={q} onChange={(e) => setQ(e.target.value)} aria-label={t("search")} />
        <FilterBox count={[zone, missing, q.trim()].filter(Boolean).length} onClear={clearFilters} testId="eq-filter">
        <select className="input" value={zone} onChange={(e) => setZone(e.target.value)} aria-label={t("zone")}>
          <option value="">{t("allZones")}</option>{zones.data?.map((z) => <option key={z.id} value={z.id}>{lang === "ar" ? z.name_ar : z.name_en}</option>)}
          <option value="none">{t("noZone")}</option>
        </select>
        <label className="check"><input type="checkbox" checked={missing} onChange={(e) => setMissing(e.target.checked)} />{t("missingBaseOnly")}</label>
        </FilterBox>
      </div>
      {hidden.length > 0 && <div className="banner warn" data-testid="eq-hidden"><span>{t("org_eqHidden")} {hidden.join("، ")}</span>
        <button className="btn" onClick={clearFilters}>{t("org_eqShow")}</button></div>}
      <fieldset className="plain" disabled={busy}>
      <div className="card glass bulkbar">
        <select className="input" value={bulk.code} onChange={(e) => setBulk({ ...bulk, code: e.target.value })} aria-label={t("bulkType")}>
          <option value="">{t("bulkType")}…</option>{cols.map((c) => <option key={c.code} value={c.code}>{name(c.code)}</option>)}
        </select>
        <input className="input num" type="number" min={0} max={9999} value={Number.isNaN(bulk.qty) ? "" : bulk.qty} onChange={(e) => setBulk({ ...bulk, qty: readQty(e.target.value) })} aria-label={t("bulkQty")} style={{ width: 110, flex: "none" }} />
        <button className="btn" disabled={!ready || !bulk.code || badQty(bulk.qty) || !rows.length} onClick={applyBulk}>{t("bulkApply")} ({nf(rows.length)})</button>
      </div>
      <Loaded of={need}>{() => rows.length === 0 ? <Empty /> : (
        <div className="card glass" style={{ padding: "6px 16px" }}>
          <div className="tw">
            <table className="t sticky1 fit qtys" style={{ minWidth: 210 + cols.length * 78 }}>
              <thead><tr><th>{t("store")}</th>{cols.map((c) => <th key={c.code} title={name(c.code)} style={{ textAlign: "center" }}><span className="th-eq"><EqIcon code={c.code} icon={c.icon} size={18} /><span>{name(c.code)}</span></span></th>)}<th>{t("date")}</th></tr></thead>
              <tbody>
                {rows.map((s) => {
                  const has = eq.data?.find((e) => e.store_code === s.store_code);
                  return (
                    <tr key={s.store_code} style={dirty.has(s.store_code) ? { background: "rgba(255,90,0,.06)" } : undefined}>
                      <td><b>{s.name}</b><div className="code num">{s.store_code}{!has && <span style={{ color: "var(--alarm)" }}> · {t("noBase")}</span>}</div></td>
                      {cols.map((c) => { const v = value(s.store_code, c.code); return (
                        <td key={c.code} style={{ textAlign: "center" }}>
                          <span className="qty-l bn-only" aria-hidden="true"><EqIcon code={c.code} icon={c.icon} size={16} />{name(c.code)}</span>
                          {c.check
                            ? <input type="checkbox" style={{ width: 22, height: 22, accentColor: "var(--ember)" }} checked={v > 0} onChange={(e) => setVal(s.store_code, c.code, e.target.checked ? 1 : 0)} aria-label={`${s.store_code} ${name(c.code)}`} />
                            : <input className="input num qty" style={{ minHeight: 40, textAlign: "center", borderColor: badQty(v) ? "var(--alarm)" : undefined }}
                                type="number" inputMode="numeric" min={0} max={9999} value={Number.isNaN(v) ? "" : v}
                                aria-label={`${s.store_code} ${name(c.code)}`} onChange={(e) => setVal(s.store_code, c.code, readQty(e.target.value))} />}
                        </td>
                      ); })}
                      <td className="code qty-end">{dirty.has(s.store_code) ? t("changed") : has ? df(has.updated_at) : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}</Loaded>
      </fieldset>
      {dirtyCount > 0 && <div className="savebar" data-testid="eq-savebar">{saveButtons}</div>}
    </Shell>
  );
}
