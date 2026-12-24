import { useState, type FormEvent, type ReactNode } from "react";
import { useI18n } from "../lib/i18n";
import { useAuth } from "../lib/auth";
import { usePublicSettings } from "../lib/api";
import { Tools } from "../components/Shell";
import { IS_ISOLATED } from "../lib/config";
import { pinLock } from "../lib/pinLock";

export const LOGO = "./brand/talabat-mart.png";

/** Hero illustration: a glass orb with the brand pin, and one badge per technical area around it —
 *  fire safety, refrigeration and air conditioning share the same platform. */
function Badge({ x, y, fill, children }: { x: number; y: number; fill: string; children: ReactNode }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <circle r="22" fill={fill} stroke="rgba(255,255,255,.55)" strokeWidth="1.5" />
      <g fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{children}</g>
    </g>
  );
}
function Art() {
  return (
    <svg className="art" viewBox="0 0 360 260" width="100%" aria-hidden="true">
      <defs>
        <radialGradient id="orb" cx="40%" cy="35%" r="70%"><stop offset="0" stopColor="#ffffff" stopOpacity=".28" /><stop offset="1" stopColor="#ffffff" stopOpacity=".04" /></radialGradient>
        <linearGradient id="pin" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#FF8A4C" /><stop offset="1" stopColor="#F15A24" /></linearGradient>
      </defs>
      <ellipse cx="190" cy="140" rx="150" ry="104" fill="url(#orb)" stroke="rgba(255,255,255,.22)" />
      <path d="M40 210 C 120 150, 230 230, 330 120" fill="none" stroke="rgba(255,255,255,.35)" strokeWidth="2" strokeDasharray="5 8" />
      <g transform="translate(150 40)">
        <path d="M40 0c26 0 46 20 46 46 0 34-46 86-46 86S-6 80-6 46C-6 20 14 0 40 0z" fill="url(#pin)" />
        {/* shield with a check: "under control", not tied to one discipline */}
        <path d="M40 22l18 7v13c0 12-8 20-18 24-10-4-18-12-18-24V29z" fill="#fff" />
        <path d="M32 44l6 6 11-12" fill="none" stroke="#F15A24" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
      </g>
      {/* fire safety */}
      <Badge x={70} y={110} fill="#F15A24"><path d="M0-11c3 6 8 9 8 15a8 8 0 0 1-16 0c0-4 2-6 4-8 0 4 2 5 3 5 0-5-1-8 1-12z" fill="#fff" stroke="none" /></Badge>
      {/* refrigeration */}
      <Badge x={300} y={92} fill="#1C8DD6"><path d="M0-11v22M-9.5-5.5l19 11M-9.5 5.5l19-11M-3-8l3 3 3-3M-3 8l3-3 3 3" /></Badge>
      {/* air conditioning */}
      <Badge x={262} y={206} fill="#0E9F8E"><path d="M-10-4h13a4 4 0 1 0-4-4M-10 2h17a4 4 0 1 1-4 4M-10 8h8" /></Badge>
    </svg>
  );
}

export function AuthLayout({ children }: { children: ReactNode }) {
  const { t, lang } = useI18n();
  const { data: ps } = usePublicSettings();
  const appName = (lang === "ar" ? ps?.app_name_ar : ps?.app_name_en) || t("app");
  return (
    <div className="login">
      <section className="login-hero">
        <div className="login-top">
          <span className="logo-chip"><img src={LOGO} alt="talabat mart" /></span>
          <div style={{ display: "flex", gap: 8 }}><Tools /></div>
        </div>
        <Art />
        <div>
          <p className="kick">{appName}</p>
          <h1>{t("loginHero")}</h1>
          <p className="kick" style={{ opacity: .8, marginTop: 10 }}>{t("loginDisciplines")}</p>
        </div>
      </section>
      <div className="login-side">{children}</div>
    </div>
  );
}

export default function Login() {
  const { t, lang } = useI18n();
  const { signIn, signInWithPin, idleExpired, sessionExpired } = useAuth();
  const { data: ps } = usePublicSettings();
  // the chosen method is remembered; the number/username only when the person ticks "remember me" (never the secret)
  const [mode, setMode] = useState<"password" | "pin">(() => (localStorage.getItem("fs-login-mode") as "pin") === "pin" ? "pin" : "password");
  const [remember, setRemember] = useState(() => localStorage.getItem("fs-login-remember") === "1");
  const [u, setU] = useState(() => (remember ? localStorage.getItem("fs-login-id") : null) ?? ""); const [p, setP] = useState("");
  const [show, setShow] = useState(false);
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const [touched, setTouched] = useState(false);
  // QA-001: in PIN mode the helper names the PIN; password mode keeps the configured public message
  const msg = mode === "pin" ? t("loginSubPin") : (lang === "ar" ? ps?.login_message_ar : ps?.login_message_en) || t("loginSub");
  const idErr = touched && !u.trim() ? t("required") : "";
  const secretErr = touched && (!p ? t("required") : mode === "pin" && p.length < 4 ? t("pinShort") : "");

  function switchMode(m: "password" | "pin") { setMode(m); setP(""); setErr(""); setShow(false); setTouched(false); }

  // only after a sign-in that worked: a wrong or another person's number must not stay on the device
  function keepLogin() {
    localStorage.setItem("fs-login-mode", mode);
    if (remember) { localStorage.setItem("fs-login-remember", "1"); localStorage.setItem("fs-login-id", u.trim()); }
    else { localStorage.removeItem("fs-login-remember"); localStorage.removeItem("fs-login-id"); }
  }
  function lockedText(until: string | null) {
    const l = pinLock(until);
    if (l.kind !== "until") return t(l.kind === "long" ? "sh_pinLockedLong" : "pinLocked");
    const at = new Intl.DateTimeFormat(lang === "ar" ? "ar-EG-u-nu-latn" : "en-GB", { hour: "numeric", minute: "2-digit", timeZone: "Africa/Cairo" }).format(l.at);
    return `${t("sh_pinLockedUntil")} ${at}`;
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (!u.trim() || !p || (mode === "pin" && p.length < 4)) return;
    setBusy(true); setErr("");
    try {
      if (mode === "pin") {
        const r = await signInWithPin(u, p);
        if (r === "ok") keepLogin();
        else if (typeof r === "object") setErr(lockedText(r.lockedUntil));
        else setErr(t(r === "bad" ? "pinBad" : r === "nostaff" ? "noStaff" : r === "network" ? "loginNetwork" : "errorGeneric"));
      } else {
        const r = await signIn(u, p);
        if (r === "ok") keepLogin();
        else if (r.startsWith("db:")) setErr(`${t("errorGeneric")} (${r.slice(3)})`);
        else setErr(t(r === "rate" ? "tooMany" : r === "nostaff" ? "noStaff" : r === "network" ? "loginNetwork" : "badLogin"));
      }
    } catch { setErr(t("errorGeneric")); }
    setBusy(false);
  }

  const eye = (
    <button type="button" className="lf-eye" onClick={() => setShow(!show)} aria-label={show ? t("hide") : t("show")} aria-pressed={show}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {show ? <><path d="M3 3l18 18" /><path d="M10.6 5.1A9.8 9.8 0 0 1 12 5c5 0 9 4.5 10 7-.4 1-1.2 2.3-2.3 3.5M6.6 6.6C4.6 7.9 3.1 10 2 12c1 2.5 5 7 10 7 1.6 0 3.1-.4 4.4-1.1" /><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" /></>
          : <><path d="M2 12c1-2.5 5-7 10-7s9 4.5 10 7c-1 2.5-5 7-10 7S3 14.5 2 12z" /><circle cx="12" cy="12" r="3" /></>}
      </svg>
    </button>
  );

  return (
    <AuthLayout>
      <form className="box" onSubmit={submit} noValidate>
        <h2>{t("signIn")}</h2>
        <p className="sub">{msg}</p>
        {IS_ISOLATED && <div className="banner warn" data-testid="preview-isolated">{t("previewIsolated")}</div>}
        {(idleExpired || sessionExpired) && <div className="banner info">{t(sessionExpired ? "sessionExpired" : "sessionEnded")}</div>}
        <div className="lseg" role="tablist" aria-label={t("signIn")}>
          <button type="button" role="tab" aria-selected={mode === "password"} onClick={() => switchMode("password")}>{t("byPassword")}</button>
          <button type="button" role="tab" aria-selected={mode === "pin"} onClick={() => switchMode("pin")}>{t("byPin")}</button>
        </div>
        <div className="lf">
          <label htmlFor="login-id">{t("loginId")}</label>
          <div className={`lf-box ${idErr ? "bad" : ""}`}>
            <input id="login-id" autoComplete="username" autoCapitalize="none" spellCheck={false} dir="ltr" inputMode="text"
              placeholder="01xxxxxxxxx" value={u} onChange={(e) => setU(e.target.value)} aria-invalid={!!idErr} aria-describedby={idErr ? "login-id-err" : undefined} />
          </div>
          {idErr && <span className="lf-err" id="login-id-err">{idErr}</span>}
        </div>
        <div className="lf">
          <label htmlFor="login-secret">{mode === "pin" ? t("pinLabel") : t("password")}</label>
          <div className={`lf-box ${secretErr ? "bad" : ""}`}>
            {mode === "password"
              ? <input id="login-secret" type={show ? "text" : "password"} autoComplete="current-password" dir="ltr" value={p}
                  onChange={(e) => setP(e.target.value)} aria-invalid={!!secretErr} aria-describedby={secretErr ? "login-secret-err" : undefined} />
              : <input id="login-secret" className="num pin" type={show ? "text" : "password"} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]*" maxLength={6} dir="ltr"
                  placeholder="••••" value={p} onChange={(e) => setP(e.target.value.replace(/[^0-9\u0660-\u0669]/g, ""))}
                  aria-invalid={!!secretErr} aria-describedby={secretErr ? "login-secret-err" : undefined} />}
            {eye}
          </div>
          {secretErr && <span className="lf-err" id="login-secret-err">{secretErr}</span>}
        </div>
        <label className="check"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} data-testid="login-remember" />{t("sh_remember")}</label>
        {err && <div className="banner bad" role="alert">{err}</div>}
        <button className="lbtn" disabled={busy}>{busy ? t("signingIn") : t("signIn")}</button>
        <p className="lf-help">{t("sh_pwForgot")}</p>
      </form>
    </AuthLayout>
  );
}
