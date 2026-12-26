import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Shell } from "../../components/Shell";
import { FilterBox } from "../../components/FilterBar";
import { Empty, Field, Loaded } from "../../components/ui";
import { Icon } from "../../components/icons";
import { useI18n } from "../../lib/i18n";
import { useAuth } from "../../lib/auth";
import { useCan } from "../../lib/access";
import { useCatalog } from "../../lib/catalog";
import { useDeptInfo } from "../../lib/filters";
import { isMissing, useEquipmentSearch, type SearchParams, type SearchRow } from "../../lib/history";
import { useWhen } from "./Faults";

/** current state of a unit in one word: switched off, has open faults, or fine */
function UnitStatus({ r }: { r: SearchRow }) {
  const { t, nf } = useI18n();
  if (!r.active) return <span className="pill p-none" data-status="inactive">{t("inactive")}</span>;
  if (r.open_faults > 0) return <span className="pill p-bad" data-status="open">{nf(r.open_faults)} {t("es_openFaults")}</span>;
  return <span className="pill p-ok" data-status="ok">{t("es_noOpen")}</span>;
}

/** Find any unit the user may see: by branch code, name / number / serial, type — or several at once. Filters live in the URL. */
export default function EquipmentSearch() {
  const { t, lang, nf } = useI18n();
  const { staff } = useAuth(); const can = useCan(); const admin = staff?.role === "admin";
  const [sp, setSp] = useSearchParams();
  const catalog = useCatalog(); const dinfo = useDeptInfo(); const when = useWhen();
  // typing is applied to the URL (and the server) after a short pause
  const [store, setStore] = useState(sp.get("store") ?? ""); const [q, setQ] = useState(sp.get("q") ?? "");
  // the address as it is when the pause ends: a type or department chosen meanwhile must stay
  const latest = useRef({ sp, setSp }); latest.current = { sp, setSp };
  const urlStore = sp.get("store") ?? ""; const urlQ = sp.get("q") ?? "";
  const applied = useRef({ store: urlStore, q: urlQ });   // what the boxes and the address last agreed on
  // the address changed by something else (a link, back): the boxes follow it
  useEffect(() => {
    if (applied.current.store === urlStore && applied.current.q === urlQ) return;
    applied.current = { store: urlStore, q: urlQ }; setStore(urlStore); setQ(urlQ);
  }, [urlStore, urlQ]);
  useEffect(() => {
    const want = { store: store.trim(), q: q.trim() };
    if (want.store === applied.current.store && want.q === applied.current.q) return;   // nothing typed
    const h = setTimeout(() => {
      const { sp, setSp } = latest.current;
      const n = new URLSearchParams(sp); applied.current = want;
      for (const k of ["store", "q"] as const) { if (want[k]) n.set(k, want[k]); else n.delete(k); }
      if (n.toString() !== sp.toString()) setSp(n, { replace: true });
    }, 350);
    return () => clearTimeout(h);
  }, [store, q]);
  const set = (k: string, v: string) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); setSp(n, { replace: true }); };

  const params: SearchParams = useMemo(() => ({
    store: sp.get("store") ?? undefined, q: sp.get("q") ?? undefined, type: sp.get("type") ?? undefined, dept: sp.get("dept") ?? undefined,
    active: (sp.get("active") as SearchParams["active"]) ?? "all",
  }), [sp]);
  const asked = !!(params.store || params.q || params.type || params.dept);
  const s = useEquipmentSearch(params, asked);
  const rows = s.data?.pages.flatMap((p) => p.rows) ?? [];
  const total = s.data?.pages[0]?.total ?? 0;
  const dept = params.dept ?? "";
  const types = (catalog.data ?? []).filter((c) => c.kind === "type" && (!dept || c.department === dept));
  const clear = () => { setStore(""); setQ(""); setSp(new URLSearchParams(), { replace: true }); };

  return (
    <Shell title={t("equipmentHub")}>
      <div className="grid" style={{ maxWidth: 900 }}>
        <section className="card glass" style={{ padding: 12, display: "flex", gap: 8, flexWrap: "wrap" }} data-testid="eq-tools">
          {(can("equipment.register") || can("equipment.edit") || can("equipment.activate") || can("equipment.catalog")) && <Link className="btn" to="/admin/assets"><Icon name="fridge" size={16} />{t("maintEquipment")}</Link>}
          {admin && <Link className="btn" to="/admin/equipment"><Icon name="equipment" size={16} />{t("equipment")}</Link>}
          {can("faults.view") && <Link className="btn" to="/faults"><Icon name="wrench" size={16} />{t("fridgeFaults")}</Link>}
          {(can("labels.print") || can("labels.templates")) && <Link className="btn" to="/admin/labels"><Icon name="qr" size={16} />{t("labels")}</Link>}
          {(can("audits.view") || can("audits.perform")) && <Link className="btn" to="/audits"><Icon name="inspections" size={16} />{t("audits")}</Link>}
          {admin && <Link className="btn" to="/admin/maintenance-settings"><Icon name="settings" size={16} />{t("maintSettings")}</Link>}
        </section>
        <section className="card glass" style={{ padding: 14, display: "grid", gap: 10 }} data-testid="es-form">
          <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 10 }}>
            <Field label={t("es_store")} hint={t("es_storeHint")}>
              <input className="input num" value={store} maxLength={60} autoCapitalize="characters" autoCorrect="off" spellCheck={false} inputMode="text" enterKeyHint="search"
                onChange={(e) => setStore(e.target.value)} placeholder="DS20" data-testid="es-store" />
            </Field>
            <Field label={t("es_q")} hint={t("es_qHint")}>
              <input className="input" type="search" value={q} maxLength={80} autoCorrect="off" spellCheck={false} enterKeyHint="search"
                onChange={(e) => setQ(e.target.value)} placeholder="RE-3" data-testid="es-q" />
            </Field>
          </div>
          <div className="es-more">
            <FilterBox count={[dept, params.type, params.active !== "all"].filter(Boolean).length} testId="es">
              <Field label={t("es_dept")}>
                <select className="input" value={dept} onChange={(e) => { const n = new URLSearchParams(sp); if (e.target.value) n.set("dept", e.target.value); else n.delete("dept"); n.delete("type"); setSp(n, { replace: true }); }} data-testid="es-dept">
                  <option value="">{t("all")}</option>
                  {dinfo.units.map((d) => <option key={d.code} value={d.code}>{lang === "ar" ? d.name_ar : d.name_en}</option>)}
                </select>
              </Field>
              <Field label={t("es_type")}>
                <select className="input" value={params.type ?? ""} onChange={(e) => set("type", e.target.value)} data-testid="es-type">
                  <option value="">{t("all")}</option>
                  {types.map((c) => <option key={c.code} value={c.code}>{lang === "ar" ? c.name_ar : c.name_en} ({c.code})</option>)}
                </select>
              </Field>
            <div className="chips" role="group" aria-label={t("es_state")}>
              {(["all", "active", "inactive"] as const).map((v) => (
                <button key={v} type="button" className="chip" aria-pressed={(params.active ?? "all") === v} onClick={() => set("active", v === "all" ? "" : v)}>
                  {t(v === "all" ? "all" : v === "active" ? "active" : "inactive")}
                </button>
              ))}
            </div>
            </FilterBox>
            {asked && <button className="btn" onClick={clear} data-testid="es-clear">{t("es_clear")}</button>}
          </div>
        </section>

        {!asked ? <Empty text={t("es_start")} />
          : s.error && isMissing(s.error) ? <div className="banner info" role="status">{t("es_notReady")}</div>
          : !s.data ? <Loaded of={[s]}>{() => null}</Loaded>
          : rows.length === 0 ? <Empty text={t("es_none")} />
          : (
            <section style={{ display: "grid", gap: 8 }} aria-live="polite">
              <p className="muted" style={{ margin: 0 }} data-testid="es-count">{nf(total)} {t("es_results")}</p>
              <div className="rowlist" data-testid="es-results">
                {rows.map((r) => {
                  const body = (
                    <>
                      <span className="rowhead"><span><b className="num">{r.label}</b>{r.name && <> · {r.name}</>}
                        <span className="muted"> — {lang === "ar" ? r.type_ar ?? r.type_code : r.type_en ?? r.type_code}</span></span><UnitStatus r={r} /></span>
                      <span style={{ minWidth: 0 }}>
                        <span className="code num">{r.store_code}</span> · {r.store_name}
                        {(r.zone_ar || r.zone_en) && <span className="muted"> · {lang === "ar" ? r.zone_ar : r.zone_en}</span>}<br />
                        <span className="code num">{t("es_number")}: {nf(r.number)}{r.serial_no ? ` · ${t("es_serial")}: ${r.serial_no}` : ""}{r.last_fault_at ? ` · ${t("hLastFault")}: ${when(r.last_fault_at)}` : ""}</span>
                      </span>
                    </>
                  );
                  return r.can_history
                    ? <Link key={r.id} to={`/asset/${r.id}`} className="rowitem one" data-testid="es-row" data-id={r.id}>{body}</Link>
                    : <div key={r.id} className="rowitem one" data-testid="es-row" data-id={r.id}>{body}</div>;
                })}
              </div>
              {s.hasNextPage && (
                <button className="btn" style={{ justifySelf: "center" }} disabled={s.isFetchingNextPage} onClick={() => s.fetchNextPage()} data-testid="es-more">
                  {s.isFetchingNextPage ? t("loading") : `${t("es_more")} (${nf(rows.length)} / ${nf(total)})`}
                </button>
              )}
            </section>
          )}
      </div>
    </Shell>
  );
}
