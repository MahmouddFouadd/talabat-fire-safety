import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { Icon } from "./icons";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { useI18n, type TKey } from "../lib/i18n";
import { errorText } from "../lib/errors";
import type { StoreStatus } from "../lib/types";

/* toasts */
type Toast = { id: number; text: string; kind?: "ok" | "bad" };
const ToastCtx = createContext<(text: string, kind?: Toast["kind"]) => void>(() => undefined);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [list, setList] = useState<Toast[]>([]);
  const push = useCallback((text: string, kind?: Toast["kind"]) => {
    const id = Date.now() + Math.random();
    setList((l) => [...l, { id, text, kind }]);
    setTimeout(() => setList((l) => l.filter((t) => t.id !== id)), 3200);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">{list.map((t) => <div key={t.id} className={`toast ${t.kind ?? ""}`}>{t.text}</div>)}</div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);
export function useErrorToast() {
  const toast = useToast(); const { lang } = useI18n();
  return (e: unknown) => toast(errorText(e, lang), "bad");
}

/* modal */
export function Modal({ title, onClose, children, wide, footer }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean; footer?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>("input,select,textarea,button")?.focus();
    // Escape closes only the top dialog (a confirmation opened over another dialog must not close both)
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && ref.current && [...document.querySelectorAll(".modal")].pop() === ref.current) onClose(); };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = ""; prev?.focus(); };
  }, []);
  // rendered at the page level: a dialog opened inside a card must not be clipped or covered by the cards after it
  return createPortal(
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={ref} className={`modal glass ${wide ? "wide" : ""}`} role="dialog" aria-modal="true" aria-label={title}>
        <h3>{title}</h3>
        {children}
        {footer && <div className="actions">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/** A row's secondary actions behind one "⋯" button: a sheet (bottom sheet on phones) with one full-width line per action.
 *  Keeps lists readable on small screens; every action stays one tap away and keeps its own label and test id. */
export type MenuAction = { label: string; onClick?: () => void; to?: string; danger?: boolean; testid?: string };
export function ActionMenu({ title, actions, testid }: { title: string; actions: (MenuAction | false | null | undefined)[]; testid?: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const list = actions.filter((a): a is MenuAction => !!a);
  if (!list.length) return null;
  return (
    <>
      <button type="button" className="iconbtn menu-btn" onClick={() => setOpen(true)} aria-haspopup="dialog" data-testid={testid}
        aria-label={`${t("ui_moreActions")} — ${title}`} title={t("ui_moreActions")}><Icon name="dots" size={20} /></button>
      {open && (
        <Modal title={title} onClose={() => setOpen(false)}>
          <div className="acct-sheet">
            {list.map((a) => a.to
              ? <Link key={a.label} className={`acct-row ${a.danger ? "danger" : ""}`} to={a.to} data-testid={a.testid} onClick={() => setOpen(false)}><span>{a.label}</span></Link>
              : <button key={a.label} type="button" className={`acct-row ${a.danger ? "danger" : ""}`} data-testid={a.testid} onClick={() => { setOpen(false); a.onClick?.(); }}><span>{a.label}</span></button>)}
          </div>
        </Modal>
      )}
    </>
  );
}

/** In-app confirmation (never the browser's confirm/prompt): ask(text) → yes/no; askText(text, opts) → the typed text or null.
 *  Keyboard: the first control is focused, Enter confirms, Escape cancels; focus returns to where it was. */
export function useConfirm() {
  const { t } = useI18n();
  type State = { text: string; resolve: (v: boolean | string | null) => void; danger?: boolean; input?: { label: string; min: number } };
  const [state, setState] = useState<State | null>(null);
  const [value, setValue] = useState("");
  const ask = (text: string, danger?: boolean) => new Promise<boolean>((resolve) => setState({ text, danger, resolve: (v) => resolve(v === true) }));
  const askText = (text: string, opts: { label: string; min?: number; danger?: boolean }) => new Promise<string | null>((resolve) => {
    setValue("");
    setState({ text, danger: opts.danger, input: { label: opts.label, min: opts.min ?? 1 }, resolve: (v) => resolve(typeof v === "string" ? v : null) });
  });
  const close = (v: boolean | string | null) => { state?.resolve(v); setState(null); };
  const ok = !state?.input || value.trim().length >= state.input.min;
  const yes = () => { if (ok) close(state?.input ? value.trim() : true); };
  const node = state ? (
    <Modal title={t("confirm")} onClose={() => close(state.input ? null : false)}
      footer={<>
        <button className="btn" onClick={() => close(state.input ? null : false)} data-testid="confirm-no">{t("cancel")}</button>
        <button className={`btn ${state.danger ? "wine" : "pri"}`} disabled={!ok} onClick={yes} data-testid="confirm-yes">{t("confirm")}</button>
      </>}>
      <p style={{ margin: 0 }}>{state.text}</p>
      {state.input && (
        <Field label={state.input.label}>
          <input className="input" value={value} maxLength={300} onChange={(e) => setValue(e.target.value)} data-testid="confirm-input"
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); yes(); } }} />
        </Field>
      )}
    </Modal>
  ) : null;
  return { ask, askText, node };
}

/** value null = cannot be computed from the records: shown as "—", never as 0 */
export function Kpi({ dot, label, value, hint, onClick, unit }: { dot: string; label: string; value: number | null; hint?: string; onClick?: () => void; unit?: string }) {
  const { nf } = useI18n();
  const Tag = onClick ? "button" : "div";
  return (
    <Tag className="kpi glass" onClick={onClick}>
      <div className="lab"><i className={`dot d-${dot}`} />{label}</div>
      <div className="val num">{value === null ? "—" : nf(value)}{value !== null && unit ? <small> {unit}</small> : null}</div>
      {hint && <div className="hint">{hint}</div>}
    </Tag>
  );
}

export function StatusPill({ s }: { s: StoreStatus }) {
  const { t } = useI18n();
  return <span className={`pill p-${s}`}><i className={`dot d-${s}`} />{t(`st_${s}` as TKey)}</span>;
}
export function OverallPill({ s }: { s: "ok" | "warn" }) {
  const { t } = useI18n();
  return <span className={`pill p-${s === "ok" ? "ok" : "warn"}`}>{t(s === "ok" ? "ov_ok" : "ov_warn")}</span>;
}

export function Loading() { const { t } = useI18n(); return <div className="center"><div className="spinner" /><span className="muted">{t("loading")}</span></div>; }
export function ErrorBox({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { t, lang } = useI18n();
  return <div className="banner bad" role="alert"><span>{errorText(error, lang)}</span>{onRetry && <button className="btn" onClick={onRetry}>{t("retry")}</button>}</div>;
}
/** Shows the children only when every list has really loaded. A failed or paused (no internet) load is an error with a
 *  retry button — never an empty or zero value that looks real. */
export function Loaded({ of, children }: { of: { data: unknown; error: unknown; fetchStatus: string; refetch: () => unknown }[]; children: () => ReactNode }) {
  const missing = of.filter((x) => x.data === undefined);
  if (!missing.length) return <>{children()}</>;
  const failed = missing.find((x) => x.error); const paused = missing.some((x) => x.fetchStatus === "paused");
  if (failed || paused) return <ErrorBox error={failed?.error ?? new Error("Failed to fetch")} onRetry={() => missing.forEach((x) => void x.refetch())} />;
  return <Loading />;
}
export function Empty({ text }: { text?: string }) { const { t } = useI18n(); return <div className="empty">{text ?? t("empty")}</div>; }

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: ReactNode }) {
  // clicking the title of a field made of buttons must not press the first button
  const onClick = (e: MouseEvent<HTMLLabelElement>) => {
    if (e.currentTarget.control instanceof HTMLButtonElement && (e.target as Element).closest("button,a,input,select,textarea,label") === e.currentTarget) e.preventDefault();
  };
  return <label className="field" onClick={onClick}>{label}{children}{hint && <small>{hint}</small>}{error && <span className="err">{error}</span>}</label>;
}

export function Pager({ page, count, size, onPage }: { page: number; count: number; size: number; onPage: (p: number) => void }) {
  const { t, nf } = useI18n();
  const pages = Math.max(1, Math.ceil(count / size));
  if (pages <= 1) return null;
  return (
    <div className="pager">
      <button className="btn" disabled={page === 0} onClick={() => onPage(page - 1)}>{t("prev")}</button>
      <span className="num">{t("page")} {nf(page + 1)} {t("of")} {nf(pages)}</span>
      <button className="btn" disabled={page >= pages - 1} onClick={() => onPage(page + 1)}>{t("nextPage")}</button>
    </div>
  );
}
