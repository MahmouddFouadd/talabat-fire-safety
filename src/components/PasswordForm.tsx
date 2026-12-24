import { useState } from "react";
import { useAuth } from "../lib/auth";
import { errorText } from "../lib/errors";
import { useI18n } from "../lib/i18n";
import { strong, tooLong } from "../lib/password";
import { Modal, useToast } from "./ui";

/** the new password twice, checked the same way on the forced screen and in the account's dialog */
export function usePasswordForm(askCurrent: boolean, onDone?: () => void) {
  const { t, lang } = useI18n(); const { changePassword } = useAuth();
  const [cur, setCur] = useState(""); const [a, setA] = useState(""); const [b, setB] = useState(""); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  async function save() {
    if (busy) return;
    if (askCurrent && !cur) return setErr(t("sh_pwCurrentNeeded"));
    if (!strong(a)) return setErr(t(tooLong(a) ? "sh_pwTooLong" : "pwRule"));
    if (a !== b) return setErr(t("pwMismatch"));
    setBusy(true); setErr("");
    const r = await changePassword(a, askCurrent ? cur : undefined);
    setBusy(false);
    if (r === "ok") onDone?.();
    else setErr(r === "current" ? t("sh_pwCurrentBad") : errorText(r.error, lang));
  }
  const input = (label: string, v: string, set: (s: string) => void, id: string, hint?: string) => (
    <label className="field">{label}<input className="input" type="password" dir="ltr" autoComplete={id === "pw-current" ? "current-password" : "new-password"} data-testid={id}
      value={v} onChange={(e) => { setErr(""); set(e.target.value); }} />{hint && <small>{hint}</small>}</label>
  );
  const fields = <>
    {askCurrent && input(t("sh_pwCurrent"), cur, setCur, "pw-current", t("sh_pwForgot"))}
    {input(t("newPassword"), a, setA, "pw-new", t("pwRule"))}
    {input(t("confirmPassword"), b, setB, "pw-again")}
    {err && <div className="banner bad" role="alert">{err}</div>}
  </>;
  return { save, busy, fields };
}

export function PasswordDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n(); const toast = useToast();
  const f = usePasswordForm(true, () => { toast(t("sh_pwSaved"), "ok"); onClose(); });
  return (
    <Modal title={t("sh_myPassword")} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>{t("cancel")}</button><button className="btn pri" type="submit" form="pw-form" disabled={f.busy} data-testid="pw-save">{t("setPassword")}</button></>}>
      <form id="pw-form" style={{ display: "grid", gap: 14 }} noValidate onSubmit={(e) => { e.preventDefault(); void f.save(); }}>{f.fields}</form>
    </Modal>
  );
}
