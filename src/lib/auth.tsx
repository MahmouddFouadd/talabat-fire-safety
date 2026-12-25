import { useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { isAuthRetryableFetchError, type Session } from "@supabase/supabase-js";
import { AUTH_KEY, cut, supabase } from "./supabase";
import { forgetLists, keepLists, keepStaff, keptStaff } from "./deviceCache";
import { errorCode } from "./errors";
import { LOGIN_DOMAIN } from "./config";
import type { Staff } from "./types";

interface AuthState {
  session: Session | null;
  staff: Staff | null;
  loading: boolean;
  mustChangePassword: boolean;
  /** signed in, but the user could not be loaded (no internet): offer a retry instead of the login screen */
  startFailed: boolean;
  /** opened from the copy kept on this device, because the server did not answer; goes on trying by itself */
  offline: boolean;
  retryStart: () => Promise<void>;
  idleExpired: boolean;
  /** true when the session could not be renewed (refresh token revoked/expired) and the user was signed out */
  sessionExpired: boolean;
  signIn: (username: string, password: string) => Promise<"ok" | "bad" | "rate" | "nostaff" | "network" | `db:${string}`>;
  signInWithPin: (identifier: string, pin: string) => Promise<"ok" | "bad" | { lockedUntil: string | null } | "nostaff" | "network" | "error">;
  /** ends the session on this device only */
  signOut: () => Promise<void>;
  /** ends every session of this person; an error means nothing was ended and the person is still signed in */
  signOutAll: () => Promise<unknown>;
  /** with `current`, that password is checked first ("current" = it is wrong) */
  changePassword: (pw: string, current?: string) => Promise<"ok" | "current" | { error: unknown }>;
}

const Ctx = createContext<AuthState | null>(null);

export const toEmail = (username: string) => `${username.trim().toLowerCase()}@${LOGIN_DOMAIN}`;

/** Arabic-Indic / Persian digits → 0-9 so "٠١٠…" typed on an Arabic keyboard works. */
export const latinDigits = (v: string) => v.replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (c) => String((c.charCodeAt(0) & 0xf) % 10));
export const looksLikePhone = (v: string) => /^[+0-9 ()-]{8,20}$/.test(latinDigits(v).trim());

/** A mobile number is resolved to its login e-mail by the database; anything else is a username. */
async function resolveEmail(identifier: string): Promise<string> {
  const id = latinDigits(identifier).trim();
  if (looksLikePhone(id)) {
    const { data, error } = await supabase.rpc("login_email", { p_identifier: id });
    if (!error && typeof data === "string" && data) return data;
  }
  return toEmail(id);
}

let lastStaffError = "";
async function loadStaff(uid: string): Promise<Staff | null> {
  const { data, error } = await supabase.from("staff").select("*").eq("auth_user_id", uid).eq("active", true).maybeSingle();
  lastStaffError = error ? `${error.code ?? ""} ${error.message ?? ""}`.trim() : "";
  return (data as Staff) ?? null;
}

const ACTIVITY = "fs-last-activity";
/** Signing in is activity: written before the session exists, or the idle check would read the time of the previous use and sign out at once. */
const touch = () => localStorage.setItem(ACTIVITY, String(Date.now()));
const stored = () => localStorage.getItem(AUTH_KEY) !== null;
/** The saved session; `offline` = there is one, but its token is too old to use and no server answered to renew it. */
async function savedSession(): Promise<{ session: Session | null; offline: boolean }> {
  const { data, error } = await supabase.auth.getSession();
  return { session: data.session, offline: !data.session && isAuthRetryableFetchError(error) && stored() };
}
/** Ends the session on this device in every case. Without a valid token and without internet supabase-js refuses to sign
    out and leaves the session saved, so it would come back by itself with the internet. */
async function leaveDevice(unreachable = !navigator.onLine) {
  if (unreachable) localStorage.removeItem(AUTH_KEY);        // also avoids waiting for a renewal that cannot succeed
  const { error } = await supabase.auth.signOut({ scope: "local" });
  if (error) localStorage.removeItem(AUTH_KEY);
  await forgetLists();
}
/** the account of the saved session, readable without the server */
function savedUid(): string | null { try { return JSON.parse(localStorage.getItem(AUTH_KEY) ?? "null")?.user?.id ?? null; } catch { return null; } }
const noAnswer = () => errorCode(new Error(lastStaffError.trim())) === "NETWORK";
/** how long a start waits for the server before it opens from the copy on this device */
const START_MS = 4000;
const after = (ms: number) => new Promise<null>((ok) => setTimeout(() => ok(null), ms));

/** Listeners outside React (api.ts) report a session that can no longer be renewed. */
const expiredListeners = new Set<() => void>();
export function reportSessionExpired() { expiredListeners.forEach((f) => f()); }

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [staff, setStaff] = useState<Staff | null>(null);
  const [loading, setLoading] = useState(true);
  const [idleExpired, setIdleExpired] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [startFailed, setStartFailed] = useState(false);
  const [offline, setOffline] = useState(false);
  const qc = useQueryClient();
  // the last limit received from the server; the default only before the first answer ever
  const idleMinutes = useRef(Number(localStorage.getItem("fs-idle-minutes")) || 480);
  const staffRef = useRef<Staff | null>(null);
  staffRef.current = staff;
  /** opened without internet and with a token too old to use: nothing can be asked from the server */
  const cutOff = useRef(false); cutOff.current = (startFailed || offline) && !session;
  cut.on = offline && !session;

  const closed = useCallback(() => { setSession(null); setStaff(null); setStartFailed(false); setOffline(false); }, []);

  useEffect(() => {
    let alive = true;
    supabase.rpc("public_settings").then(({ data }) => {
      const m = Number((data as Record<string, unknown> | null)?.session_idle_minutes);
      if (m > 0) { idleMinutes.current = m; localStorage.setItem("fs-idle-minutes", String(m)); }
    });
    void (async () => {
      const uid = savedUid(); const kept = uid ? await keptStaff(uid) : null;
      const ask = (async () => { const x = await savedSession(); return { ...x, staff: x.session ? await loadStaff(x.session.user.id) : null }; })();
      // renewing an old session without internet takes half a minute: with a copy on the device nobody waits for it
      const r = kept ? await Promise.race([ask, after(navigator.onLine ? START_MS : 0)]) : await ask;
      if (!alive) return;
      const session = r?.session ?? null; const s = r?.staff ?? null;
      // stored(): the idle check may have signed this device out while the user was being loaded
      const failed = !r || r.offline || (!!session && !s && !!lastStaffError && stored());
      const copy = !!kept && stored() && (!r || r.offline || (failed && noAnswer()));
      if (session) setSession(session);
      if (s) void keepStaff(s);
      setStaff(s ?? (copy ? kept : null)); setOffline(copy && !s); setStartFailed(failed && !copy);
      setLoading(false);
    })();
    // Never await Supabase calls inside this callback: supabase-js holds its auth lock while the
    // callback runs, so a query here deadlocks every later request (endless "Loading…").
    //
    // A token refresh (every ~hour, and on app resume) must NOT reload or clear the staff row:
    // before, one failed/timed-out query during a refresh set staff=null and the app dropped to
    // the login screen in the middle of work. Staff is cleared only when the session is gone, and
    // a failed lookup keeps the staff we already have.
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (s) cut.on = false;
      if (s || event === "SIGNED_OUT" || !stored()) setSession(s);
      // no session yet is not "signed out" while the app works from the copy on this device
      if (!s && event !== "SIGNED_OUT" && stored()) return;
      if (!s) { setStaff(null); if (event === "SIGNED_OUT") { setStartFailed(false); setOffline(false); void forgetLists(); } return; }
      setSessionExpired(false);
      const current = staffRef.current;
      if (event === "TOKEN_REFRESHED" && current?.auth_user_id === s.user.id) return;
      setTimeout(async () => {
        const next = await loadStaff(s.user.id);
        if (next) { setStaff(next); setStartFailed(false); setOffline(false); void keepStaff(next); }
        else if (!lastStaffError) { setStaff(null); setOffline(false); }          // row really missing / deactivated
        else if (staffRef.current && staffRef.current.auth_user_id !== s.user.id) setStaff(null); // different user, nothing to keep
        // otherwise: transient error → keep the current staff
      }, 0);
    });
    const onExpired = () => {
      setSessionExpired(true);
      leaveDevice().finally(closed);
    };
    expiredListeners.add(onExpired);
    return () => { alive = false; sub.subscription.unsubscribe(); expiredListeners.delete(onExpired); };
  }, [closed]);

  // the next person on this device starts from their own start page, not from the last screen of this one
  const forgetScreen = () => history.replaceState(null, "", `${location.pathname}${location.search}`);
  // no answer from the server: the session must still leave this device
  const signOut = useCallback(async () => {
    await leaveDevice(!navigator.onLine || cutOff.current);
    forgetScreen(); closed();
  }, [closed]);
  const signOutAll = useCallback(async () => {
    if (!navigator.onLine) return new Error("Failed to fetch");
    const { error } = await supabase.auth.signOut({ scope: "global" });
    if (error) return error;
    await forgetLists(); forgetScreen(); closed();
    return null;
  }, [closed]);
  // Idle timeout only closes this device, so a phone left idle does not log the user out of the office PC.
  const signOutLocal = useCallback(async () => {
    await leaveDevice();
    closed();
  }, [closed]);

  const retryStart = useCallback(async () => {
    // supabase-js answers from its last failure for a while before it asks again; a fresh start asks at once (nothing is open on this screen)
    if (cutOff.current && navigator.onLine) { window.location.reload(); return; }
    const { session: saved, offline } = await savedSession();
    setSession(saved);
    if (!saved) { setStartFailed(offline); return; }
    const s = await loadStaff(saved.user.id);
    if (s) setStaff(s);
    setStartFailed(!s && !!lastStaffError && stored());
  }, []);
  useEffect(() => {
    if (!startFailed) return;
    window.addEventListener("online", retryStart);
    return () => window.removeEventListener("online", retryStart);
  }, [startFailed, retryStart]);

  // opened from the copy on this device: go on asking the server, without touching what the person is doing
  useEffect(() => {
    if (!offline) return;
    let on = true; let busy = false;
    const again = async () => {
      if (busy || !navigator.onLine || document.visibilityState === "hidden") return;
      busy = true;
      try {
        const { session: saved, offline: still } = await savedSession();
        if (!on || still) return;
        if (!saved) { if (!stored()) { setSessionExpired(true); void forgetLists(); closed(); } return; }
        cut.on = false; setSession(saved);
        const s = await loadStaff(saved.user.id);
        if (!on || (!s && lastStaffError)) return;                 // no answer yet
        setStaff(s); setOffline(false);
        if (s) void keepStaff(s); else void forgetLists();         // deactivated meanwhile
      } finally { busy = false; }
    };
    void again();
    const iv = window.setInterval(again, 20_000);
    window.addEventListener("online", again); document.addEventListener("visibilitychange", again);
    return () => { on = false; window.clearInterval(iv); window.removeEventListener("online", again); document.removeEventListener("visibilitychange", again); };
  }, [offline, closed]);
  // the server answers again: everything on the screen is read anew
  const wasOffline = useRef(false);
  useEffect(() => { if (wasOffline.current && !offline && staffRef.current) void qc.invalidateQueries(); wasOffline.current = offline; }, [offline, qc]);

  // lists kept in memory belong to one user: drop them when somebody else signs in on this device
  const staffId = staff?.id ?? null; const lastStaff = useRef(staffId);
  useEffect(() => { if (lastStaff.current && lastStaff.current !== staffId) qc.clear(); lastStaff.current = staffId; }, [staffId, qc]);
  useEffect(() => (staffId ? keepLists(qc, staffId) : undefined), [staffId, qc]);

  // idle timeout — tracked across reloads
  const open = !!session || offline;
  useEffect(() => {
    if (!open) return;
    const KEY = ACTIVITY;
    const last = Number(localStorage.getItem(KEY) || Date.now());
    if (Date.now() - last > idleMinutes.current * 60_000) { setIdleExpired(true); signOutLocal(); return; }
    // throttled: touch, scroll and typing all count as activity (scrolling a long list is still "using" the app)
    let lastBump = 0;
    const bump = () => { const n = Date.now(); if (n - lastBump > 5_000) { lastBump = n; localStorage.setItem(KEY, String(n)); } };
    bump();
    const events = ["pointerdown", "touchstart", "keydown", "input", "wheel", "scroll"];
    events.forEach((e) => window.addEventListener(e, bump, { passive: true, capture: true }));
    const check = () => {
      const l = Number(localStorage.getItem(KEY) || Date.now());
      if (Date.now() - l > idleMinutes.current * 60_000) { setIdleExpired(true); signOutLocal(); }
    };
    const iv = window.setInterval(check, 60_000);
    document.addEventListener("visibilitychange", check);   // back to the app after a break: check, do not count it as activity
    return () => { events.forEach((e) => window.removeEventListener(e, bump, { capture: true })); window.clearInterval(iv); document.removeEventListener("visibilitychange", check); };
  }, [open, signOutLocal]);

  // The database keeps the "temporary password" mark (migration 41); the one in the profile can be edited by the person.
  // An older database or no answer: the profile decides alone, as before.
  const [tempPassword, setTempPassword] = useState(false);
  useEffect(() => {
    setTempPassword(false);
    if (!staffId || localStorage.getItem("fs-login-method") === "pin") return;
    let alive = true;
    supabase.rpc("my_password_is_temporary").then(({ data }) => { if (alive) setTempPassword(data === true); });
    return () => { alive = false; };
  }, [staffId]);

  const signIn: AuthState["signIn"] = async (username, password) => {
    setIdleExpired(false); setSessionExpired(false);
    localStorage.setItem("fs-login-method", "password");
    touch();
    const { data, error } = await supabase.auth.signInWithPassword({ email: await resolveEmail(username), password });
    // no answer from the server (offline, blocked, 5xx) is not a wrong password
    if (error) return error.status === 429 ? "rate" : !error.status || error.status >= 500 ? "network" : "bad";
    const s = await loadStaff(data.user.id);
    if (!s) { const e = lastStaffError; await supabase.auth.signOut(); return e ? `db:${e}` : "nostaff"; }
    setStaff(s);
    touch();
    return "ok";
  };

  const signInWithPin: AuthState["signInWithPin"] = async (identifier, pin) => {
    setIdleExpired(false); setSessionExpired(false);
    const { data, error } = await supabase.functions.invoke("pin-login", { body: { identifier: latinDigits(identifier).trim(), pin: latinDigits(pin) } });
    if (error) {
      if (error.name === "FunctionsFetchError") return "network";
      let body: { error?: string; until?: string } = {};
      try { body = (await (error as { context?: Response }).context?.json()) ?? {}; } catch { /* ignore */ }
      return body.error === "LOCKED" ? { lockedUntil: body.until ?? null } : body.error === "BAD" ? "bad" : "error";
    }
    const tokens = data as { access_token?: string; refresh_token?: string };
    if (!tokens?.access_token || !tokens.refresh_token) return "error";
    localStorage.setItem("fs-login-method", "pin");
    touch();
    const { data: sd, error: se } = await supabase.auth.setSession({ access_token: tokens.access_token, refresh_token: tokens.refresh_token });
    if (se || !sd.user) return "error";
    const s = await loadStaff(sd.user.id);
    if (!s) { await supabase.auth.signOut(); return "nostaff"; }
    setStaff(s);
    touch();
    return "ok";
  };

  const changePassword: AuthState["changePassword"] = async (pw, current) => {
    if (current !== undefined) {
      const { error } = await supabase.auth.signInWithPassword({ email: session?.user.email ?? "", password: current });
      if (error) return error.code === "invalid_credentials" || error.status === 400 ? "current" : { error };
    }
    const { error } = await supabase.auth.updateUser({ password: pw, data: { must_change_password: false } });
    if (error) return { error };
    setTempPassword(false);
    await supabase.auth.signOut({ scope: "others" });   // a changed password must not leave old sessions alive elsewhere
    const { data } = await supabase.auth.getSession(); setSession(data.session);
    return "ok";
  };

  // someone who signed in with a PIN is not forced to set a password (PIN-only use is allowed)
  const mustChangePassword = !!session && (!!session.user.user_metadata?.must_change_password || tempPassword) && localStorage.getItem("fs-login-method") !== "pin";

  return <Ctx.Provider value={{ session, staff, loading, mustChangePassword, startFailed, offline, retryStart, idleExpired, sessionExpired, signIn, signInWithPin, signOut, signOutAll, changePassword }}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error("AuthProvider missing");
  return v;
}
