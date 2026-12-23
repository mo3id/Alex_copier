"use client";

import { useCallback, useEffect, useState } from "react";
import { useI18n } from "@/i18n/context";
import PrinterLoader from "@/components/PrinterLoader";
import RefreshButton from "@/components/RefreshButton";
import ExportButton from "@/components/ExportButton";
import TablePrintButton from "@/components/TablePrintButton";
import { useAutoRefresh } from "@/hooks/useAutoRefresh";
import CompanyTabs, { type CompanyTabOption } from "@/components/CompanyTabs";
import { numberFormatter } from "@/components/reports/format";
import { SectionIcon } from "@/components/design/PageSurface";
import { SECTION_THEME, type SectionKey } from "@/components/design/sections";

interface SatisfactionSummary {
  averageRating: number;
  ratedRequests: number;
  totalRequests: number;
  openRequests: number;
}

const EMPTY: SatisfactionSummary = {
  averageRating: 0,
  ratedRequests: 0,
  totalRequests: 0,
  openRequests: 0,
};

/**
 * Customer satisfaction is a rating average plus three counts, so like the cash
 * report it renders headline cards rather than a paginated table.
 */
export default function CustomerSatisfactionPage() {
  const { t, locale } = useI18n();
  const [summary, setSummary] = useState<SatisfactionSummary>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [companies, setCompanies] = useState<CompanyTabOption[]>([]);
  const [companyId, setCompanyId] = useState("");

  const fetchSummary = async () => {
    try {
      const query = companyId ? `?companyId=${encodeURIComponent(companyId)}` : "";
      const res = await fetch(`/api/reports/satisfaction${query}`);
      if (!res.ok) {
        setSummary(EMPTY);
        return;
      }
      const data = await res.json();
      setSummary({ ...EMPTY, ...(data?.summary ?? {}) });
    } catch {
      setSummary(EMPTY);
    } finally {
      setLoading(false);
    }
  };

  const { refresh, refreshing } = useAutoRefresh(fetchSummary, ["service-requests"]);

  useEffect(() => {
    fetch("/api/companies")
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => {
        if (Array.isArray(data)) setCompanies(data);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchSummary();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId]);

  const cards = [
    { label: t("reports.averageRatings"), value: Math.round(summary.averageRating * 10) / 10, star: true, accent: "bg-blue-50 text-blue-700" },
    { label: t("reports.ratedRequests"), value: summary.ratedRequests, accent: "bg-violet-50 text-violet-700" },
    { label: t("reports.totalRequests"), value: summary.totalRequests, accent: "bg-slate-50 text-slate-700" },
    { label: t("reports.openRequests"), value: summary.openRequests, accent: "bg-amber-50 text-amber-700" },
  ];

  const getExport = useCallback(
    () => ({
      headers: [t("reports.item"), t("reports.value")],
      rows: cards.map((card) => [card.label, String(card.value)]),
      // Every sheet names the company, the period and the day it was printed:
      // a paper with only a row count cannot be filed or traced back.
      meta: [
        {
          label: t("common.company"),
          value: companyId
            ? companies.find((row) => row.id === companyId)?.nameAr ||
              companies.find((row) => row.id === companyId)?.name ||
              t("reports.allCompanies")
            : t("reports.allCompanies"),
        },
        { label: t("reports.period"), value: t("reports.allPeriods") },
        {
          label: t("reports.printDate"),
          value: new Date().toLocaleDateString(locale === "ar" ? "ar-EG-u-nu-latn" : "en-GB", {
            timeZone: "Africa/Cairo",
            day: "numeric",
            month: "long",
            year: "numeric",
          }),
        },
      ],
    }),
    // `cards` is rebuilt each render from `summary`, so depend on the values.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [summary, t, companyId, companies, locale],
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className={`flex items-center gap-3 rounded-2xl border px-4 py-3 ${SECTION_THEME.receivables.surface} ${SECTION_THEME.receivables.border}`}>
          <SectionIcon section="receivables" />
          <h1 className="text-xl font-bold sm:text-2xl">{t("reports.customerSatisfaction")}</h1>
        </div>
        <div className="flex items-center gap-2">
          <TablePrintButton page="reports" title={t("reports.customerSatisfaction")} filename="satisfaction" getRows={getExport} />
          <ExportButton filename="customer-satisfaction" getExport={getExport} disabled={loading} />
          <RefreshButton onRefresh={refresh} refreshing={refreshing} />
        </div>
      </div>

      {companies.length > 0 && (
        <CompanyTabs companies={companies} value={companyId} onChange={setCompanyId} />
      )}

      {loading ? (
        <div className="flex min-h-[320px] items-center justify-center">
          <PrinterLoader size="md" />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {cards.map((card) => (
            <div key={card.label} className={`rounded-2xl border border-slate-200 p-4 shadow-sm ${card.accent}`}>
              <div className="text-xs font-medium opacity-80">{card.label}</div>
              <div className="mt-2 text-xl font-bold sm:text-2xl">{card.star ? "★ " : ""}{numberFormatter(card.value, locale)}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
