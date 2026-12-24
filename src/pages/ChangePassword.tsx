import { useI18n } from "../lib/i18n";
import { useAuth } from "../lib/auth";
import { usePasswordForm } from "../components/PasswordForm";
import { AuthLayout } from "./Login";

export { strong } from "../lib/password";

export default function ChangePassword() {
  const { t } = useI18n();
  const { signOut } = useAuth();
  const { save, busy, fields } = usePasswordForm(false);
  return (
    <AuthLayout>
      <form className="box" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <h1 style={{ margin: "0 0 6px", fontSize: 22 }}>{t("newPassword")}</h1>
        <p className="muted" style={{ marginTop: 0 }}>{t("mustChange")}</p>
        <div style={{ display: "grid", gap: 14 }}>
          {fields}
          <button className="btn pri lg" disabled={busy}>{t("setPassword")}</button>
          <button type="button" className="btn" onClick={signOut}>{t("signOut")}</button>
        </div>
      </form>
    </AuthLayout>
  );
}
