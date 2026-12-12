import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Shell } from "../../components/Shell";
import { Empty, ErrorBox, Loading } from "../../components/ui";
import { Icon } from "../../components/icons";
import { Qr } from "../../components/Qr";
import { useStores } from "../../lib/api";
import { sortAssets, useAssets } from "../../lib/maint";
import { useI18n } from "../../lib/i18n";
import type { Asset } from "../../lib/types";

const ROOM: Partial<Record<Asset["type_code"], string>> = { WC: "Walk in Chiller", WF: "Walk in Freezer", FRESH: "Fresh Room" };

/** Text on the plate, as on the branch plates: "DS45 - FR1", "DS45 - Walk in Chiller", "DS45 - AC 1". */
export function plateText(a: Asset, sameType: number) {
  const room = ROOM[a.type_code];
  if (room) return { code: a.store_code, name: sameType > 1 || a.number > 1 ? `${room} ${a.number}` : room, big: false };
  if (a.type_code === "AC") return { code: a.store_code, name: `AC ${a.number}`, big: true };
  return { code: a.store_code, name: `${a.type_code}${a.number}`, big: true };
}
/** Link opened by the QR: the unit's history page (sign-in and permissions still apply). */
export const unitUrl = (id: string) => `${window.location.origin}${window.location.pathname}#/asset/${id}`;

export function Plate({ a, sameType }: { a: Asset; sameType: number }) {
  const p = plateText(a, sameType);
  return (
    <div className="plate" data-testid={`plate-${a.label}`}>
      <div className="plate-in">
        <div className="plate-title" dir="ltr"><b>{p.code}</b><span className={p.big ? "big" : ""}> - {p.name}</span></div>
        <div className="plate-foot">
          <img src="./brand/talabat-mart.png" alt="talabat mart" />
          <Qr text={unitUrl(a.id)} size={86} label={`QR ${p.code} - ${p.name}`} />
        </div>
      </div>
    </div>
  );
}

/** Admin: printable equipment plates with QR per branch (A4, 2 per row). */
export default function Labels() {
  const { t, nf } = useI18n();
  const [params, setParams] = useSearchParams();
  const store = params.get("store") ?? "";
  const stores = useStores(); const assets = useAssets(store || null);
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const list = useMemo(() => (assets.data ?? []).filter((a) => a.active).sort(sortAssets), [assets.data]);
  const count = (a: Asset) => list.filter((x) => x.type_code === a.type_code).length;
  const shown = list.filter((a) => !skip.has(a.id));
  const cur = stores.data?.find((s) => s.store_code === store);

  return (
    <Shell title={t("labels")} actions={store && shown.length ? <button className="btn pri" onClick={() => window.print()} data-testid="print"><Icon name="report" size={16} />{t("print")} ({nf(shown.length)})</button> : undefined}>
      <div className="no-print" style={{ display: "grid", gap: 10, marginBottom: 12, maxWidth: 640 }}>
        <select className="input" value={store} aria-label={t("chooseBranch")} onChange={(e) => { setSkip(new Set()); setParams(e.target.value ? { store: e.target.value } : {}); }} data-testid="label-branch">
          <option value="">{t("chooseBranch")}</option>
          {stores.data?.filter((s) => s.active).map((s) => <option key={s.store_code} value={s.store_code}>{s.name} · {s.store_code}</option>)}
        </select>
        {cur && <p className="code" style={{ margin: 0 }}>{t("labelsHint")} <Link to={`/admin/branch/${cur.store_code}`}>{cur.name}</Link></p>}
        {list.length > 0 && (
          <div className="chips" aria-label={t("labelsPick")}>
            {list.map((a) => (
              <button key={a.id} type="button" className="chip num" aria-pressed={!skip.has(a.id)}
                onClick={() => setSkip((s) => { const n = new Set(s); if (n.has(a.id)) n.delete(a.id); else n.add(a.id); return n; })}>{a.label}</button>
            ))}
          </div>
        )}
      </div>
      {!store ? <Empty text={t("chooseBranch")} /> : assets.isLoading ? <Loading /> : assets.error ? <ErrorBox error={assets.error} /> : !shown.length ? <Empty text={t("noEquipment")} /> : (
        <div className="plates" data-testid="plates">{shown.map((a) => <Plate key={a.id} a={a} sameType={count(a)} />)}</div>
      )}
    </Shell>
  );
}
