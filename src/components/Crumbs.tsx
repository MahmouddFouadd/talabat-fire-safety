import { Fragment } from "react";
import { Link } from "react-router-dom";
import { useI18n } from "../lib/i18n";

/** Breadcrumbs back to the dashboard: company → zone → branch → equipment → history. */
export function Crumbs({ items }: { items: { to?: string; label: string }[] }) {
  const { t } = useI18n();
  return (
    <nav aria-label={t("breadcrumb")} className="crumbs" data-testid="crumbs">
      {items.map((i, k) => (
        <Fragment key={k}>
          {k > 0 && <span aria-hidden="true">›</span>}
          {i.to && k < items.length - 1 ? <Link to={i.to}>{i.label}</Link> : <span aria-current={k === items.length - 1 ? "page" : undefined}>{i.label}</span>}
        </Fragment>
      ))}
    </nav>
  );
}
