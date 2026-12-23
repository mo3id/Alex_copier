"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useI18n } from "@/i18n/context";
import PrinterLoader from "@/components/PrinterLoader";
import RefreshButton from "@/components/RefreshButton";
import ExportButton from "@/components/ExportButton";
import TablePrintButton from "@/components/TablePrintButton";
import CompanyTabs, { type CompanyTabOption } from "@/components/CompanyTabs";
import { useAutoRefresh } from "@/hooks/useAutoRefresh";
import { moneyFormatter } from "@/components/reports/format";
import { SectionIcon } from "@/components/design/PageSurface";
import { SECTION_THEME, type SectionKey } from "@/components/design/sections";

interface TreasurySummaryItem {
  id: string;
  name: string;
  code: string;
  type: string;
  currency: string;
  currentBalance: number;
  companyId: string | null;
  company?: { id: string; name: string; nameAr: string | null } | null;
}

interface CashSummary {
  totalCollected: number;
  totalPendingVerification: number;
  totalExpenses: number;
  netCash: number;
  treasuryBalance?: number;
  treasuryIn?: number;
  treasuryOut?: number;
  treasuryNetMovement?: number;
  treasuryOpeningBalance?: number;
  treasuries?: TreasurySummaryItem[];
}

const EMPTY: CashSummary = {
  totalCollected: 0,
  totalPendingVerification: 0,
  totalExpenses: 0,
  netCash: 0,
  treasuryBalance: 0,
  treasuryIn: 0,
  treasuryOut: 0,
  treasuries: [],
};

export default function CashPositionPage() {
  const { t, locale } = useI18n();
  const [summary, setSummary] = useState<CashSummary>(EMPTY);
  const [companies, setCompanies] = useState<CompanyTabOption[]>([]);
  const [companyId, setCompanyId] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/companies")
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => {
        if (Array.isArray(data)) setCompanies(data);
      })
      .catch(() => {});
  }, []);

  const fetchSummary = useCallback(async () => {
    try {
      const qs = companyId ? `?companyId=${encodeURIComponent(companyId)}` : "";
      const res = await fetch(`/api/reports/cash${qs}`);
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
  }, [companyId]);

  const { refresh, refreshing } = useAutoRefresh(fetchSummary, ["settlements", "expenses", "treasury"]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchSummary();
  }, [fetchSummary]);

  // Read top to bottom as one sum: opening + in − out = closing. The
  // settlements and expenses figures below are a different question (what was
  // collected and spent through settlements), so they are labelled as such.
  const cards = [
    { label: t("reports.treasuryOpening"), value: summary.treasuryOpeningBalance ?? 0, accent: "bg-slate-50 text-slate-700" },
    { label: t("treasury.totalIn"), value: summary.treasuryIn ?? 0, accent: "bg-emerald-50 text-emerald-700" },
    { label: t("treasury.totalOut"), value: summary.treasuryOut ?? 0, accent: "bg-rose-50 text-rose-700" },
    { label: t("reports.treasuryNetMovement"), value: summary.treasuryNetMovement ?? 0, accent: (summary.treasuryNetMovement ?? 0) >= 0 ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700" },
    { label: t("treasury.totalBalance"), value: summary.treasuryBalance ?? 0, accent: "bg-sky-50 text-sky-700" },
    { label: t("reports.settlementsCollected"), value: summary.totalCollected, accent: "bg-teal-50 text-teal-700" },
    { label: t("reports.totalPendingVerification"), value: summary.totalPendingVerification, accent: "bg-amber-50 text-amber-700" },
    { label: t("reports.totalExpenses"), value: summary.totalExpenses, accent: "bg-orange-50 text-orange-700" },
    { label: t("reports.settlementsNet"), value: summary.netCash, accent: summary.netCash >= 0 ? "bg-blue-50 text-blue-700" : "bg-rose-50 text-rose-700" },
  ];

  // What the sheet says about itself: which company, which period, and when it
  // was printed. Without these three a filed report cannot be traced back.
  const scopeLabel = useMemo(() => {
    if (!companyId) return t("companies.allCompanies");
    const company = companies.find((item) => item.id === companyId);
    return company?.name ?? t("companies.allCompanies");
  }, [companyId, companies, t]);

  const printDateLabel = useMemo(
    () =>
      new Date().toLocaleDateString(locale === "ar" ? "ar-EG-u-nu-latn" : "en-GB", {
        timeZone: "Africa/Cairo",
        day: "numeric",
        month: "long",
        year: "numeric",
      }),
    [locale],
  );

  // The printed and exported figures carry the same formatting the screen shows:
  // Arabic digits with separators in Arabic, and the currency on a money column.
  const formatValue = useCallback(
    (value: number) => moneyFormatter(value, locale),
    [locale],
  );

  // The workbook keeps the raw figures so they can be summed; the sheet prints
  // the formatted ones. One payload for both would break one of the two.
  const getExportRows = useCallback(
    () => ({
      headers: [t("reports.item"), t("reports.value")],
      rows: cards.map((card) => [card.label, String(card.value)]),
      columnTypes: ["text", "number"] as ("text" | "number")[],
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [summary, t],
  );

  const getExport = useCallback(
    () => ({
      headers: [t("reports.item"), t("reports.value")],
      rows: cards.map((card) => [card.label, formatValue(card.value)]),
      meta: [
        { label: t("common.company"), value: scopeLabel },
        { label: t("reports.period"), value: t("reports.allPeriods") },
        { label: t("reports.printDate"), value: printDateLabel },
      ],
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [summary, t],
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className={`flex items-center gap-3 rounded-2xl border px-4 py-3 ${SECTION_THEME.cash.surface} ${SECTION_THEME.cash.border}`}>
          <SectionIcon section="cash" />
          <h1 className="text-xl font-bold sm:text-2xl">{t("reports.liveCashPosition")}</h1>
        </div>
        <div className="flex items-center gap-2">
          <TablePrintButton page="reports" title={t("reports.liveCashPosition")} filename="cash-report" getRows={getExport} />
          <ExportButton filename="live-cash-position" getExport={getExportRows} columnTypes={["text", "number"]} disabled={loading} />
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
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {cards.map((card) => (
              <div key={card.label} className={`rounded-2xl border border-slate-200 p-4 shadow-sm ${card.accent}`}>
                <div className="text-xs font-medium opacity-80">{card.label}</div>
                <div className="mt-2 text-xl font-bold sm:text-2xl">{moneyFormatter(card.value, locale)}</div>
              </div>
            ))}
          </div>
          <p className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50">
            {t("reports.cashExplainer")}
          </p>

          {summary.treasuries && summary.treasuries.length > 0 && (
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <h2 className="mb-3 text-base font-bold text-slate-800">{t("treasury.treasuriesList")}</h2>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {summary.treasuries.map((tr) => (
                  <div key={tr.id} className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-800">{tr.name}</span>
                      <span className="rounded bg-slate-200 px-2 py-0.5 text-xs font-medium text-slate-700">{tr.code}</span>
                    </div>
                    <div className="mt-1 text-xs text-slate-500">
                      {tr.company?.nameAr || tr.company?.name || t("ui.forAllCompanies_2")}
                    </div>
                    <div className={`mt-2 text-lg font-bold ${tr.currentBalance >= 0 ? "text-emerald-700" : "text-rose-600"}`}>
                      {moneyFormatter(tr.currentBalance, locale)}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
