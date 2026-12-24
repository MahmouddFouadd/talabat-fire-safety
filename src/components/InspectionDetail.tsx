import { useNavigate } from "react-router-dom";
import { rpc, useInspection, useInspectionItems, useInvalidate } from "../lib/api";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { EqIcon, useEq } from "./EqIcon";
import { useConfirm, useErrorToast, useToast } from "./ui";
import { useI18n, type TKey } from "../lib/i18n";
import { ErrorBox, Loading, Modal, OverallPill } from "./ui";
import type { Inspection } from "../lib/types";

export function InspectionDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const { t, nf, df } = useI18n();
  const { data: r, isLoading, error, refetch } = useInspection(id); const nav = useNavigate();
  const items = useInspectionItems([id]); const eqm = useEq(); const { staff } = useAuth();
  const inv = useInvalidate(); const toast = useToast(); const toastErr = useErrorToast(); const confirmBox = useConfirm();
  async function remove() {
    if (!r) return;
    try {
      // how many faults go with it, from the database
      const { count, error: e } = await supabase.from("issues").select("id", { count: "exact", head: true }).eq("inspection_id", id);
      if (e || count == null) throw e ?? new Error("Failed to fetch");
      const reason = await confirmBox.askText(`${t("deleteConfirm")} ${r.inspection_code} — ${r.store_name_snapshot}؟${count ? ` ${t("deleteInspectionNote")} (${nf(count)})` : ""}`, { label: t("ac_reason"), min: 3, danger: true });
      if (!reason) return;
      await rpc("admin_delete_inspection", { p_id: id, p_reason: reason }); await inv("inspections", "issues", "dashboard", "store-status", "latest-per-store"); toast(t("deleted"), "ok"); onClose(); } catch (e) { toastErr(e); }
  }
  const v = (x: string | null) => (x ? t(`v_${x}` as TKey) : "—");
  const st = (s: string) => s === "na" ? <span className="pill p-none">{t("v_na")}</span> : <span className={`pill ${s === "ok" ? "p-ok" : "p-warn"}`}>{t(s === "ok" ? "ov_ok" : "ov_warn")}</span>;
  const counted = (r: Inspection, k: "p6" | "co2" | "fs") => (
    <div className="r" key={k}><span>{t(`eq_${k}` as TKey)}</span>
      <span className="num">{nf(r[`${k}_good`])} {t("good")} · {nf(r[`${k}_dmg`])} {t("dmg")} · {nf(r[`${k}_miss`])} {t("miss")} / {nf(r[`${k}_qty`])} {st(r[`${k}_qty`] ? r[`${k}_status`] : "na")}</span></div>
  );
  return (
    <Modal title={r ? `${r.store_name_snapshot} — ${r.inspection_code}` : t("loading")} onClose={onClose} wide footer={<>
      {staff?.role === "admin" && r && <button className="btn danger" style={{ marginInlineEnd: "auto" }} onClick={remove}>{t("delete")}</button>}
      {staff?.role === "admin" && r && <button className="btn" data-testid="repeat-inspection" onClick={() => { onClose(); nav(`/tech/inspect/${encodeURIComponent(r.store_code)}`); }}>{t("override")}</button>}
      <button className="btn" onClick={onClose}>{t("close")}</button></>}>
      {confirmBox.node}
      {isLoading ? <Loading /> : error || !r ? <ErrorBox error={error} onRetry={() => refetch()} /> : (
        <>
          <div className="banner info" style={{ justifyContent: "space-between" }}>
            <span>{r.store_code} · {r.zone_snapshot} · {r.tech_name_snapshot}</span><span>{r.performed_at ? `${t("fi_doneAt")}: ${df(r.performed_at, true)} · ${t("fi_sentAt")}: ` : ""}{df(r.submitted_at, true)}</span><OverallPill s={r.overall_status} />
          </div>
          <div className="rev">
            {(["p6", "co2", "fs"] as const).map((k) => counted(r, k))}
            <div className="r"><span>{t("eq_hc")}</span><span>{nf(r.hc_ok)}/{nf(r.hc_total)} · {t("hose")}: {v(r.hc_hose)} · {t("valve")}: {v(r.hc_valve)} · {t("glass")}: {v(r.hc_glass)} {st(r.hc_status)}</span></div>
            <div className="r"><span>{t("eq_al")}</span><span>{v(r.al_system)} · {t("battery")}: {v(r.al_battery)} · {t("detectors")}: {v(r.al_detectors)} · MCP: {v(r.al_mcp)} · {t("sounders")}: {v(r.al_sounders)} {st(r.al_status)}</span></div>
            {([["battery", r.al_battery_rmk], ["detectors", r.al_detectors_rmk], ["mcp", r.al_mcp_rmk], ["sounders", r.al_sounders_rmk]] as const).filter(([, x]) => x).map(([k, x]) => (
              <div className="r" key={`al-${k}`} style={{ paddingInlineStart: 18 }}><span className="muted">↳ {t(k)}</span><span>{x}</span></div>
            ))}
            {!items.data && (items.error || items.fetchStatus === "paused"
              ? <div className="banner bad" role="alert"><span>{t("fi_itemsFailed")}</span><button className="btn" onClick={() => items.refetch()}>{t("retry")}</button></div>
              : <Loading />)}
            {(items.data ?? []).map((it) => (
              <div className="r" key={it.type_code}>
                <span style={{ display: "inline-flex", gap: 8, alignItems: "center" }}><EqIcon code={it.type_code} icon={eqm.icon(it.type_code)} size={18} />{eqm.name(it.type_code)}</span>
                <span className="num">{it.kind === "count" ? `${nf(it.good ?? 0)} ${t("good")} · ${nf(it.dmg ?? 0)} ${t("dmg")} · ${nf(it.miss ?? 0)} ${t("miss")} / ${nf(it.qty)} ` : ""}{st(it.kind === "count" && !it.qty ? "na" : it.status)}{it.rmk ? ` — ${it.rmk}` : ""}</span>
              </div>
            ))}
            <div className="r"><span>{t("eq_fp")}</span><span>{r.fp_available ? `${v(r.fp_running)} · ${v(r.fp_tested)}` : t("v_na")} {st(r.fp_status)}</span></div>
          </div>
          {[["p6", r.p6_rmk], ["co2", r.co2_rmk], ["fs", r.fs_rmk], ["hc", r.hc_rmk], ["al", r.al_rmk], ["fp", r.fp_rmk]].filter(([, x]) => x).map(([k, x]) => (
            <p key={k} style={{ margin: "10px 0 0" }}><b>{t(`eq_${k}` as TKey)}:</b> {x}</p>
          ))}
          {r.general_remarks && <p><b>{t("generalRemarks")}:</b> {r.general_remarks}</p>}
          {r.duplicate_override && <div className="banner warn" style={{ marginTop: 10 }}>{t("override")}: {r.override_reason}</div>}
        </>
      )}
    </Modal>
  );
}
