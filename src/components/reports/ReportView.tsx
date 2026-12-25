"use client";

import { useEffect, useState } from "react";
import { formatNumberByLocale } from "@/lib/format-number";
import { numberFormatter } from "@/components/reports/format";
import { useI18n } from "@/i18n/context";
import { SECTION_THEME, type SectionKey } from "@/components/design/sections";
import { SectionIcon } from "@/components/design/PageSurface";
import SearchInput, { matchesQuery } from "@/components/SearchInput";
import FilterSelect from "@/components/FilterSelect";
import DateRangeFilter, { inDateRange } from "@/components/DateRangeFilter";
import Pagination from "@/components/Pagination";
import ExportButton from "@/components/ExportButton";
import ReportPrintButton from "@/components/reports/ReportPrintButton";
import CompanyTabs, { type CompanyTabOption } from "@/components/CompanyTabs";
import PrinterLoader from "@/components/PrinterLoader";
import RefreshButton from "@/components/RefreshButton";
import { useAutoRefresh } from "@/hooks/useAutoRefresh";
import type { DataEntity } from "@/lib/data-events";
import type { ReactNode } from "react";
import type { XlsxColumnType } from "@/lib/xlsx";

const PAGE_SIZE = 10;

export interface ReportColumn<T> {
  key: string;
  /** Already-translated header label. */
  header: string;
  render: (row: T) => ReactNode;
  /** Value written to CSV; defaults to the rendered text. */
  exportValue?: (row: T) => string | number;
  exportType?: XlsxColumnType;
  align?: "start" | "end" | "center";
}

export interface ReportFilterOption {
  value: string;
  label: string;
}

export interface ReportSummaryCard {
  label: string;
  value: string;
  accent: string;
}

export interface ReportViewProps<T> {
  /** Report endpoint under /api/reports. */
  endpoint: string;
  /** Report heading; falls back to the generic reports title. */
  title: string;
  /** The section this report belongs to; its icon and tint come from the map. */
  section?: SectionKey;
  /** Field holding the report's own date, if it has one worth filtering on. */
  dateOf?: (row: T) => string | null;
  searchPlaceholder: string;
  searchFields: (row: T) => Array<string | number | null | undefined>;
  columns: () => ReportColumn<T>[];
  filters?: Array<{ key: string; label: string; options: ReportFilterOption[] }>;
  filterOf?: (row: T) => Record<string, string>;
  /** Headline cards, computed from the currently filtered rows. */
  summary?: (rows: T[]) => ReportSummaryCard[];
  /** Data-store keys that should trigger an auto refresh. */
  refreshDeps?: DataEntity[];
  /**
   * Whether this report's data is split by company. False hides the company
   * tabs instead of showing a selector the server would ignore.
   */
  companyScoped?: boolean;
  filename: string;
  /** A line under the cards that explains how to read the numbers. */
  note?: ReactNode;
}

const ALIGN_CLASS = {
  start: "text-start",
  end: "text-end",
  center: "text-center",
} as const;

/**
 * Shared shell for the report pages under /reports/*.
 *
 * Fetching, search, filtering, pagination and CSV export behave identically on
 * every report, so they live here once instead of being copied into each page.
 * Each report page supplies its own columns, filters and summary cards.
 */
export default function ReportView<T>({
  endpoint,
  title,
  section,
  dateOf,
  searchPlaceholder,
  searchFields,
  columns,
  filters = [],
  filterOf,
  summary,
  refreshDeps = [],
  companyScoped = true,
  filename,
  note,
}: ReportViewProps<T>) {
  const { t, locale } = useI18n();
  // Columns depend on the active language, so the page passes a memoised
  // getter rather than a fixed array.
  const columnList = columns();
  const [rows, setRows] = useState<T[]>([]);
  const [summaryData, setSummaryData] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState<string | null>(null);
  const search = searchInput ?? "";
  const [filterValues, setFilterValues] = useState<Record<string, string>>({});
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  // Reports that carry a company dimension filter on the server, so switching
  // company re-reads the report instead of hiding rows the browser already has.
  const [companies, setCompanies] = useState<CompanyTabOption[]>([]);
  const [companyId, setCompanyId] = useState("");

  // Plain function rather than useCallback: useAutoRefresh keeps it in a ref,
  // and each report page hard-codes its own endpoint, so the fetch runs once
  // per mount. This matches the pattern on the other list pages.
  const fetchRows = async () => {
    try {
      // The period goes to the server, not to a filter over rows already in the
      // browser: a report that filtered locally answered "all periods" with a
      // page of rows it happened to hold, and changing the dates sent nothing.
      const params = new URLSearchParams();
      if (companyId) params.set("companyId", companyId);
      if (from) params.set("from", from);
      if (to) params.set("to", to);
      const query = params.toString() ? `?${params.toString()}` : "";
      const res = await fetch(`${endpoint}${query}`);
      if (!res.ok) {
        setRows([]);
        return;
      }
      const data = await res.json();
      setRows(Array.isArray(data?.rows) ? data.rows : []);
      setSummaryData(data?.summary && !Array.isArray(data.summary) ? data.summary : {});
    } catch {
      setRows([]);
    } finally {
      setLoading(false);
    }
  };

  const { refresh, refreshing } = useAutoRefresh(fetchRows, refreshDeps);

  useEffect(() => {
    if (!companyScoped) return;
    fetch("/api/companies")
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => {
        if (Array.isArray(data)) setCompanies(data);
      })
      .catch(() => {});
  }, [companyScoped]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchRows();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId, from, to]);

  const hasDateFilter = Boolean(dateOf);

  // Not memoised: filtering a few thousand rows is cheaper than tracking the
  // dependency list, and this avoids stale-closure bugs when filters change.
  const filtered = rows.filter((row) => {
    if (search && !searchFields(row).some((field) => matchesQuery(field == null ? null : String(field), search))) {
      return false;
    }

    if (filterOf) {
      const rowFilters = filterOf(row);
      for (const filter of filters) {
        const selected = filterValues[filter.key] ?? "";
        if (selected && rowFilters[filter.key] !== selected) return false;
      }
    }

    if (hasDateFilter && (from || to) && !inDateRange(dateOf!(row), from, to)) return false;

    return true;
  });

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paged = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const summaryCards = summary
    ? summary(filtered)
    : // Scalar reports read their cards from the server summary.
      Object.entries(summaryData).map(([key, value]) => ({
        label: t(`reports.${key}`),
        value: typeof value === "number" ? formatNumberByLocale(value, locale) : String(value),
        accent: "bg-slate-50 text-slate-700",
      }));

  const hasActiveFilters =
    search !== "" || from !== "" || to !== "" || Object.values(filterValues).some(Boolean);

  const resetFilters = () => {
    setSearchInput(null);
    setFilterValues({});
    setFrom("");
    setTo("");
    setPage(1);
  };

  /**
   * The sheet carries what a saved paper needs to be read later: which company
   * and which period. Without it a printed report was a bare table.
   */
  const printMeta = () => {
    const company = companies.find((row) => row.id === companyId);
    const companyLabel = company ? company.nameAr || company.name || "" : t("reports.allCompanies");
    const period = from || to ? `${from || "…"} — ${to || "…"}` : t("reports.allPeriods");
    return [
      { label: t("common.company"), value: companyLabel },
      { label: t("reports.period"), value: period },
    ];
  };

  const getExport = () => {
    const exportColumns = columns();
    const rows = filtered.map((row) =>
      exportColumns.map((column) => {
        if (column.exportValue) return String(column.exportValue(row));
        const rendered = column.render(row);
        return typeof rendered === "string" || typeof rendered === "number" ? String(rendered) : "";
      }),
    );
    // A report whose figures are its cards still has something to take away:
    // exporting only the detail rows said «لا توجد بيانات للتصدير» beside cards.
    if (rows.length === 0 && summaryCards.length > 0) {
      return {
        headers: [t("reports.exportItem"), t("reports.exportValue")],
        columnTypes: undefined,
        rows: summaryCards.map((card) => [card.label, card.value]),
        meta: printMeta(),
      };
    }
    return {
      headers: exportColumns.map((column) => column.header),
      columnTypes: exportColumns.map((column) => column.exportType),
      rows,
      meta: printMeta(),
    };
  };

  /**
   * The paper keeps the numbers the screen shows: separators, and the currency
   * on a money column. The workbook keeps the raw figures so they can be summed,
   * which is why printing and exporting no longer share one row builder: the
   * sheet printed a bare figure where the screen read «7,000 ج.م.».
   */
  const getPrintRows = () => {
    const printColumns = columns();
    const money = /(ج\.م|EGP|E£)/;
    const rows = filtered.map((row) =>
      printColumns.map((column) => {
        const value = column.exportValue ? column.exportValue(row) : undefined;
        const rendered = column.render(row);
        const renderedText =
          typeof rendered === "string" || typeof rendered === "number" ? String(rendered) : "";
        if (typeof value === "number") {
          // The screen's own text when it already carries the money formatting.
          return money.test(renderedText) ? renderedText : numberFormatter(value, locale);
        }
        if (value !== undefined && value !== null) return String(value);
        return renderedText;
      }),
    );
    if (rows.length === 0 && summaryCards.length > 0) {
      return {
        headers: [t("reports.exportItem"), t("reports.exportValue")],
        rows: summaryCards.map((card) => [card.label, card.value]),
        meta: printMeta(),
      };
    }
    return {
      headers: printColumns.map((column) => column.header),
      rows,
      meta: printMeta(),
    };
  };

  const nothingToExport = filtered.length === 0 && summaryCards.length === 0;

  return (
    <div className="space-y-6">
      <div
        className={
          "flex flex-col gap-3 md:flex-row md:items-center md:justify-between" +
          (section
            ? ` rounded-2xl border px-4 py-3 ${SECTION_THEME[section].surface} ${SECTION_THEME[section].border}`
            : "")
        }
      >
        <div className="flex items-center gap-3">
          {section ? <SectionIcon section={section} /> : null}
          <h1 className="text-xl font-bold sm:text-2xl">{title}</h1>
        </div>
        <div className="flex items-center gap-2">
          <ExportButton filename={filename} getExport={getExport} disabled={nothingToExport} />
          <ReportPrintButton title={title} filename={filename} getRows={getPrintRows} getExportRows={getExport} disabled={nothingToExport} />
          <RefreshButton onRefresh={refresh} refreshing={refreshing} />
        </div>
      </div>

      {companyScoped && companies.length > 0 && (
        <CompanyTabs
          companies={companies}
          value={companyId}
          onChange={(value) => {
            setCompanyId(value);
            setPage(1);
          }}
        />
      )}

      {summaryCards.length > 0 && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {summaryCards.map((card) => (
            <div
              key={card.label}
              className={
                section
                  ? `rounded-2xl border p-4 shadow-sm ${SECTION_THEME[section].surface} ${SECTION_THEME[section].border}`
                  : `rounded-2xl border border-slate-200 p-4 shadow-sm ${card.accent}`
              }
            >
              <div className="text-xs font-medium text-slate-600">{card.label}</div>
              <div className="mt-2 text-xl font-bold text-slate-900 sm:text-2xl">{card.value}</div>
            </div>
          ))}
        </div>
      )}

      {note && (
        <div
          className={
            section
              ? `rounded-xl border px-4 py-3 text-xs leading-6 ${SECTION_THEME[section].surface} ${SECTION_THEME[section].border} text-slate-700`
              : "rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-xs leading-6 text-sky-900"
          }
        >
          {note}
        </div>
      )}

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-1 flex-col gap-3 sm:flex-row sm:items-center">
          <SearchInput
            className="w-full sm:max-w-xs"
            value={search}
            onChange={(value) => {
              setSearchInput(value);
              setPage(1);
            }}
            placeholder={searchPlaceholder}
          />
          {filters.map((filter) => (
            <FilterSelect
              key={filter.key}
              value={filterValues[filter.key] ?? ""}
              onChange={(value) => {
                setFilterValues((current) => ({ ...current, [filter.key]: value }));
                setPage(1);
              }}
              options={filter.options}
              allLabel={t("common.all")}
            />
          ))}
          {hasDateFilter && (
            <DateRangeFilter
              from={from}
              to={to}
              onFromChange={(value) => {
                setFrom(value);
                setPage(1);
              }}
              onToChange={(value) => {
                setTo(value);
                setPage(1);
              }}
            />
          )}
        </div>
        {hasActiveFilters && (
          <button type="button" onClick={resetFilters} className="text-sm text-blue-600 hover:underline">
            {t("common.resetFilters")}
          </button>
        )}
      </div>

      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
            <tr>
              {columnList.map((column) => (
                <th
                  key={column.key}
                  className={`px-4 py-3 font-medium ${ALIGN_CLASS[column.align ?? "start"]}`}
                >
                  {column.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr>
                <td colSpan={columnList.length} className="px-4 py-10">
                  <div className="flex min-h-[220px] items-center justify-center">
                    <PrinterLoader size="md" />
                  </div>
                </td>
              </tr>
            ) : paged.length === 0 ? (
              <tr>
                <td colSpan={columnList.length} className="px-4 py-10 text-center text-slate-500">
                  {t("common.noData")}
                </td>
              </tr>
            ) : (
              paged.map((row, index) => (
                <tr key={index} className="hover:bg-slate-50">
                  {columnList.map((column) => (
                    <td
                      key={column.key}
                      className={`px-4 py-3 text-slate-700 ${ALIGN_CLASS[column.align ?? "start"]}`}
                    >
                      {column.render(row)}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {filtered.length > 0 && (
        <Pagination
          currentPage={safePage}
          totalPages={totalPages}
          onPageChange={setPage}
          totalItems={filtered.length}
          pageSize={PAGE_SIZE}
        />
      )}
    </div>
  );
}
