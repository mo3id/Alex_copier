"use client";

import { useI18n } from "@/i18n/context";

export interface CompanyTabOption {
  id: string;
  name?: string | null;
  nameAr?: string | null;
  /** Set on an archived company, shown as «مؤرشفة» beside its name. */
  archivedAt?: string | Date | null;
}

interface CompanyTabsProps {
  companies: CompanyTabOption[];
  /** "" means "all companies" */
  value: string;
  onChange: (value: string) => void;
  allLabel?: string;
  showAll?: boolean;
  ariaLabel?: string;
  className?: string;
  loading?: boolean;
}

/**
 * Company selector as tabs: "الكل" + one tab per company.
 * `""` keeps the existing "all companies" value used by every list page,
 * so no data-fetching changes are needed.
 */
export default function CompanyTabs({
  companies,
  value,
  onChange,
  allLabel,
  showAll = true,
  ariaLabel,
  className = "",
  loading = false,
}: CompanyTabsProps) {
  const { t } = useI18n();

  if (loading) {
    return (
      <div
        role="tablist"
        aria-busy="true"
        aria-label={ariaLabel || t("common.company")}
        className={`no-print flex w-full max-w-full flex-[0_0_100%] flex-nowrap items-center gap-1.5 overflow-x-auto rounded-2xl border border-slate-200 bg-white p-1.5 shadow-sm sm:w-auto sm:flex-initial sm:flex-wrap sm:overflow-visible ${className}`}
      >
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className="h-9 w-24 shrink-0 animate-pulse rounded-xl bg-slate-100 sm:flex-1" />
        ))}
        <span className="sr-only">{t("common.loading")}</span>
      </div>
    );
  }

  const tabs = [
    ...(showAll ? [{ id: "", label: allLabel || t("common.all") }] : []),
    ...companies.map((company) => ({
      id: company.id,
      // A company with no name must not surface a raw database id in the tab:
      // it reads as a broken record and tells the user nothing. An archived one
      // keeps its name and says so, so it can still be recognised.
      label: `${company.nameAr || company.name || t("ui.companyWithoutAName")}${company.archivedAt ? t("ui.archivedSuffix") : ""}`,
    })),
  ];

  // A phone gets one scrolling row. With plain `flex-wrap` in a narrow column
  // each tab fell onto its own line, so the four tabs stacked on top of each
  // other at their natural widths and the row never scrolled sideways.
  return (
    <div
      role="tablist"
      aria-label={ariaLabel || t("common.company")}
      className={`no-print flex w-full max-w-full flex-[0_0_100%] flex-nowrap items-center gap-1.5 overflow-x-auto rounded-2xl border border-slate-200 bg-white p-1.5 shadow-sm sm:w-auto sm:flex-initial sm:flex-wrap sm:overflow-visible ${className}`}
    >
      {tabs.map((tab) => (
        <button
          key={tab.id || "all"}
          type="button"
          role="tab"
          aria-selected={value === tab.id}
          onClick={() => onChange(tab.id)}
          className={`flex-none shrink-0 whitespace-nowrap rounded-xl px-3 py-2 text-sm font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 sm:min-w-24 sm:flex-1 ${
            value === tab.id
              ? "bg-sky-600 text-white shadow-sm"
              : "text-slate-600 hover:bg-slate-100"
          }`}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}
