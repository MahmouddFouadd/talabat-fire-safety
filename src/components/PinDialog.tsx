import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "../lib/supabase";
import { latinDigits } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import { pinLock } from "../lib/pinLock";
import { Field, Loaded, Modal, useConfirm, useErrorToast, useToast } from "./ui";

export const usePinStatus = () => useQuery({
  queryKey: ["my-pin"],
  queryFn: async () => { const { data, error } = await supabase.rpc("my_pin_status"); if (error) throw error; return data as { has_pin: boolean; locked: boolean; until?: string | null }; },
});
/** admin: ids of the people who have a PIN */
const usePinList = (enabled: boolean) => useQuery({
  enabled, queryKey: ["pin-list"], queryFn: async () => { const { data, error } = await supabase.rpc("admin_pin_list"); if (error) throw error; return new Set((data as string[]) ?? []); },
});

const weak = (p: string) => !/^[0-9]{4,6}$/.test(p) || /^(.)\1+$/.test(p) || "0123456789012345".includes(p) || "9876543210987654".includes(p);

/** Set / change / remove the signed-in user's own PIN. With staffId+name it is the admin version. */
export function PinDialog({ onClose, staffId, name }: { onClose: () => void; staffId?: string; name?: string }) {
  const { t } = useI18n(); const toast = useToast(); const toastErr = useErrorToast(); const qc = useQueryClient();
  const status = usePinStatus(); const list = usePinList(!!staffId); const { ask, node } = useConfirm();
  const hasPin = staffId ? !!list.data?.has(staffId) : !!status.data?.has_pin;
  const [a, setA] = useState(""); const [b, setB] = useState(""); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const digits = (v: string) => latinDigits(v).replace(/[^0-9]/g, "").slice(0, 6);

  async function save() {
    if (weak(a)) return setErr(t("pinHint"));
    if (a !== b) return setErr(t("pinMismatch"));
    setBusy(true);
    const { error } = staffId ? await supabase.rpc("admin_set_pin", { p_staff: staffId, p_pin: a }) : await supabase.rpc("set_my_pin", { p_pin: a });
    setBusy(false);
    if (error) return toastErr(error);
    await qc.invalidateQueries({ queryKey: ["my-pin"] }); await qc.invalidateQueries({ queryKey: ["pin-list"] });
    toast(t(staffId ? "saved" : "pinSaved"), "ok"); onClose();
  }
  async function remove() {
    if (!(await ask(staffId ? `${t("sh_pinRemoveQ")} — ${name}` : t("sh_pinRemoveQ"), true))) return;
    setBusy(true);
    const { error } = staffId ? await supabase.rpc("admin_set_pin", { p_staff: staffId, p_pin: null }) : await supabase.rpc("clear_my_pin");
    setBusy(false);
    if (error) return toastErr(error);
    await qc.invalidateQueries({ queryKey: ["my-pin"] }); await qc.invalidateQueries({ queryKey: ["pin-list"] });
    toast(t("saved"), "ok"); onClose();
  }
  const pinInput = (v: string, set: (s: string) => void) => (
    <input className="input num" type="password" inputMode="numeric" pattern="[0-9]*" maxLength={6} dir="ltr" autoComplete="new-password"
      style={{ fontSize: 24, letterSpacing: 10, textAlign: "center" }} value={v} onChange={(e) => { setErr(""); set(digits(e.target.value)); }} />
  );
  return (
    <Modal title={staffId ? `${t("setPinFor")} ${name}` : t("pinTitle")} onClose={onClose}
      footer={<>
        {hasPin && <button className="btn danger" disabled={busy} onClick={remove} data-testid="pin-remove">{t("pinRemove")}</button>}
        <button className="btn" onClick={onClose}>{t("cancel")}</button>
        <button className="btn pri" disabled={busy || a.length < 4} onClick={save}>{t("save")}</button>
      </>}>
      {node}
      {/* a failed or unfinished read is never shown as "no PIN" */}
      <Loaded of={[staffId ? list : status]}>{() => (
        <div className={`banner ${hasPin && !(!staffId && status.data?.locked) ? "info" : "warn"}`} data-testid="pin-state">
          {!hasPin ? t("pinNone") : !staffId && status.data?.locked ? t(pinLock(status.data.until).kind === "long" ? "sh_pinLockedNew" : "sh_pinLockedNow") : t("pinActive")}
        </div>
      )}</Loaded>
      <p className="muted" style={{ marginTop: 0 }}>{t("pinHint")}</p>
      <div style={{ display: "grid", gap: 12 }}>
        <Field label={t("pinLabel")}>{pinInput(a, setA)}</Field>
        <Field label={t("pinConfirm")}>{pinInput(b, setB)}</Field>
        {err && <div className="banner bad" role="alert">{err}</div>}
      </div>
    </Modal>
  );
}
