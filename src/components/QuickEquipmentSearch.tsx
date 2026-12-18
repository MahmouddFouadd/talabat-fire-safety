import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Icon } from "./icons";
import { useI18n } from "../lib/i18n";
import { useCatalog } from "../lib/catalog";
import { isMissing, useEquipmentSearch, type SearchParams, type SearchRow } from "../lib/history";
import { parseQuick } from "../lib/quickSearch";

const SHOWN = 5;

/** the full search page with the same search, so "all results" / Enter continue where the box left off */
const fullLink = (p: SearchParams, type: string) => {
  const u = new URLSearchParams();
  if (p.store) u.set("store", p.store); if (p.q) u.set("q", p.q); if (type) u.set("type", type);
  return `/equipment-search${u.toString() ? `?${u}` : ""}`;
};

/** Dashboard card: find any unit you may see and open its complete history in one tap. The database decides what each user finds. */
export function QuickEquipmentSearch() {
  const { t, lang, nf } = useI18n(); const nav = useNavigate();
  const catalog = useCatalog();
  const [text, setText] = useState(""); const [typed, setTyped] = useState("");
  const [type, setType] = useState("");
  useEffect(() => { const h = setTimeout(() => setTyped(text.trim()), 300); return () => clearTimeout(h); }, [text]);

  const { primary, fallback } = useMemo(() => parseQuick(typed), [typed]);
  const asked = !!(typed || type);
  const p1: SearchParams = { ...primary, type: type || undefined };
  const s1 = useEquipmentSearch(p1, asked);
  const total1 = s1.data?.pages[0]?.total;
  const useFb = !!fallback && total1 === 0;
  const p2: SearchParams = { ...(fallback ?? {}), type: type || undefined };
  const s2 = useEquipmentSearch(p2, asked && useFb);
  const s = useFb ? s2 : s1; const used = useFb ? p2 : p1;
  const rows: SearchRow[] = (s.data?.pages[0]?.rows ?? []).slice(0, SHOWN);
  const total = s.data?.pages[0]?.total ?? 0;
  const types = (catalog.data ?? []).filter((c) => c.kind === "type");
  const go = () => { if (asked) nav(fullLink(used, type)); };

  return (
    <section className="card glass" style={{ padding: 14, marginBottom: 14, display: "grid", gap: 10 }} data-testid="quick-search">
      <div className="q" style={{ margin: 0, display: "flex", gap: 8, alignItems: "center" }}><Icon name="search" size={18} />{t("qs_title")}</div>
      <form role="search" onSubmit={(e) => { e.preventDefault(); go(); }} style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <input className="input" type="search" style={{ flex: "1 1 220px" }} value={text} maxLength={80} autoCorrect="off" spellCheck={false} enterKeyHint="search"
          aria-label={t("qs_title")} placeholder={t("qs_placeholder")} onChange={(e) => setText(e.target.value)} data-testid="qs-input" />
        <select className="input" style={{ flex: "1 1 150px", maxWidth: 240 }} value={type} onChange={(e) => setType(e.target.value)} aria-label={t("es_type")} data-testid="qs-type">
          <option value="">{t("qs_anyType")}</option>
          {types.map((c) => <option key={c.code} value={c.code}>{lang === "ar" ? c.name_ar : c.name_en}</option>)}
        </select>
        <Link className="btn" to={fullLink(used, type)} data-testid="qs-advanced"><Icon name="search" size={16} />{t("qs_advanced")}</Link>
      </form>
      {!asked ? <p className="muted" style={{ margin: 0 }}>{t("qs_hint")}</p>
        : s.isLoading || (fallback && s1.isLoading) ? <p className="muted" style={{ margin: 0 }}>{t("loading")}</p>
        : s.error ? <p className="muted" style={{ margin: 0 }} role="status">{isMissing(s.error) ? t("es_notReady") : t("qs_error")}</p>
        : rows.length === 0 ? <p className="muted" style={{ margin: 0 }} data-testid="qs-none">{t("es_none")}</p>
        : (
          <div style={{ display: "grid", gap: 8 }} aria-live="polite">
            <div className="rowlist" data-testid="qs-results">
              {rows.map((r) => {
                const body = (
                  <>
                    <span style={{ minWidth: 0 }}>
                      <b className="num">{r.label}</b>{r.name && <> · {r.name}</>}
                      <span className="muted"> — {lang === "ar" ? r.type_ar ?? r.type_code : r.type_en ?? r.type_code}</span><br />
                      <span className="code num">{r.store_code}</span> · {r.store_name}
                    </span>
                    <span style={{ display: "grid", gap: 6, justifyItems: "end" }}>
                      {!r.active ? <span className="pill p-none">{t("inactive")}</span>
                        : r.open_faults > 0 ? <span className="pill p-bad">{nf(r.open_faults)} {t("es_openFaults")}</span>
                        : <span className="pill p-ok">{t("es_noOpen")}</span>}
                      {r.can_history && <span className="muted" style={{ fontSize: 12, display: "inline-flex", gap: 4, alignItems: "center" }}><Icon name="timeline" size={14} />{t("qs_history")}</span>}
                    </span>
                  </>
                );
                return r.can_history
                  ? <Link key={r.id} to={`/asset/${r.id}`} className="rowitem" data-testid="qs-row" data-id={r.id}>{body}</Link>
                  : <div key={r.id} className="rowitem" data-testid="qs-row" data-id={r.id}>{body}</div>;
              })}
            </div>
            {total > rows.length && <Link to={fullLink(used, type)} className="btn" style={{ justifySelf: "center" }} data-testid="qs-all">{t("qs_all")} ({nf(total)})</Link>}
          </div>
        )}
    </section>
  );
}
