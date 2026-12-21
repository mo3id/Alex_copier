"use client";

import CompanyTabs from "@/components/CompanyTabs";
import type { DashboardLabels } from "./labels";
import type { CompanyOption, PeriodKey } from "./types";

const PERIODS: PeriodKey[] = ["all", "month", "last_month", "last30", "last90", "today"];

/**
 * Company and period, the two controls every number on the page depends on.
 *
 * The period defaults to the current month and the comparison on the sales card
 * follows it, so "this month vs last month" is the default reading — the shape
 * a manager asks for first.
 */
export default function DashboardFilters({
  companies,
  companyId,
  period,
  labels,
  locale,
  loading,
  onCompanyChange,
  onPeriodChange,
}: {
  companies: CompanyOption[];
  companyId: string;
  period: PeriodKey;
  labels: DashboardLabels;
  locale: string | undefined;
  loading?: boolean;
  onCompanyChange: (value: string) => void;
  onPeriodChange: (value: PeriodKey) => void;
}) {
  return (
    <div className="no-print flex flex-wrap items-center gap-3">
      {companies.length > 1 ? (
        <CompanyTabs
          companies={companies}
          value={companyId}
          onChange={onCompanyChange}
          ariaLabel={labels.filters.company}
          loading={loading}
        />
      ) : null}

      <label className="inline-flex items-center gap-2 text-xs text-slate-500">
        <span>{labels.filters.period}</span>
        <select
          value={period}
          onChange={(event) => onPeriodChange(event.target.value as PeriodKey)}
          aria-label={labels.filters.period}
          className="min-w-[140px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-medium text-slate-700 shadow-sm focus:border-blue-500 focus:outline-none"
        >
          {PERIODS.map((key) => (
            <option key={key} value={key}>
              {labels.periods[key]}
            </option>
          ))}
        </select>
      </label>

      <span className="sr-only">{locale === "en" ? "Filters" : "الفلاتر"}</span>
    </div>
  );
}
