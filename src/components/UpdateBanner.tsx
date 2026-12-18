import { useEffect, useState } from "react";
import { useI18n } from "../lib/i18n";

/** A new web version is ready (service worker): a small banner instead of the browser's confirm, so a
 *  half-filled form is never interrupted; the user updates when ready ("Later" hides it until the next start). */
export const UPDATE_EVENT = "app-update-ready";

export function UpdateBanner() {
  const { t } = useI18n();
  const [apply, setApply] = useState<(() => void) | null>(null);
  useEffect(() => {
    const on = (e: Event) => setApply(() => (e as CustomEvent<() => void>).detail);
    window.addEventListener(UPDATE_EVENT, on);
    return () => window.removeEventListener(UPDATE_EVENT, on);
  }, []);
  if (!apply) return null;
  return (
    <div className="update-banner" role="status" aria-live="polite" data-testid="update-banner">
      <span>{t("updateReady")}</span>
      <button className="btn pri sm" onClick={() => apply()} data-testid="update-now">{t("updateNow")}</button>
      <button className="btn sm" onClick={() => setApply(null)}>{t("later")}</button>
    </div>
  );
}
