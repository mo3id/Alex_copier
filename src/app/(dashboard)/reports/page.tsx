"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useI18n } from "@/i18n/context";
import PrinterLoader from "@/components/PrinterLoader";
import RefreshButton from "@/components/RefreshButton";
import { useAutoRefresh } from "@/hooks/useAutoRefresh";
import { moneyFormatter, numberFormatter } from "@/components/reports/format";
import { SectionIcon } from "@/components/design/PageSurface";
import { SECTION_THEME, type SectionKey } from "@/components/design/sections";

interface Overview {
  totalContracts: number;
  totalContractValue: number;
  contractsWithValue: number;
  totalEngineers: number;
  totalOpenServiceRequests: number;
  treasuryBalance: number;
  expiringWarranties: number;
}

const EMPTY: Overview = {
  totalContracts: 0,
  totalContractValue: 0,
  contractsWithValue: 0,
  totalEngineers: 0,
  totalOpenServiceRequests: 0,
  treasuryBalance: 0,
  expiringWarranties: 0,
};

const REPORTS = [
  { href: "/reports/contracts", labelKey: "reports.contractProfitability", descKey: "reports.revenueMinusCosts", icon: "💰" },
  { href: "/reports/engineers", labelKey: "reports.engineerPerformance", descKey: "reports.visitResolutionSales", icon: "👷" },
  { href: "/reports/cash", labelKey: "reports.liveCashPosition", descKey: "reports.settlementsUnverified", icon: "💵" },
  { href: "/reports/inspection", labelKey: "reports.machinesNeedingInspection", descKey: "reports.underInspectionCount", icon: "🔍" },
  { href: "/reports/warranties", labelKey: "reports.expiringWarranties", descKey: "reports.warrantyExpiry", icon: "🛡️" },
  { href: "/reports/satisfaction", labelKey: "reports.customerSatisfaction", descKey: "reports.averageRatings", icon: "⭐" },
  { href: "/reports/investors", labelKey: "reports.investorDistribution", descKey: "reports.distributionHistory", icon: "📊" },
  { href: "/reports/spare-parts", labelKey: "reports.sparePartsMatrix", descKey: "reports.compatibilityMatrix", icon: "🔧" },
  { href: "/reports/negative-stock", labelKey: "reports.negativeStockReport", descKey: "reports.negativeStockSubtitle", icon: "📉" },
  { href: "/reports/stock-without-value", labelKey: "reports.stockWithoutValue", descKey: "reports.stockWithoutValueSubtitle", icon: "🧾" },
  { href: "/reports/company-monthly", labelKey: "reports.companyMonthly", descKey: "reports.companyMonthlySubtitle", icon: "🗓️" },
] as const;

/**
 * Landing page for the reports section.
 *
 * The reports used to be collapsible cards on a single page backed by one
 * endpoint that loaded every table at once. Each report now has its own page
 * and endpoint; this page only carries the headline numbers and the index.
 */
export default function ReportsPage() {
  const { t, locale } = useI18n();
  const [overview, setOverview] = useState<Overview>(EMPTY);
  const [loading, setLoading] = useState(true);
  // Every figure below follows this choice, the same way each sub-report does.
  // Empty means «كل الشركات», the group total.
  const [companyId, setCompanyId] = useState("");
  const [companies, setCompanies] = useState<{ id: string; name: string }[]>([]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/companies", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => {
        if (cancelled) return;
        const list = Array.isArray(data) ? data : (data?.items ?? []);
        setCompanies(list.map((c: { id: string; name: string }) => ({ id: c.id, name: c.name })));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const fetchOverview = async () => {
    try {
      const qs = companyId ? `?companyId=${encodeURIComponent(companyId)}` : "";
      const res = await fetch(`/api/reports${qs}`);
      if (!res.ok) {
        setOverview(EMPTY);
        return;
      }
      const data = await res.json();
      setOverview({ ...EMPTY, ...(data?.summary ?? {}) });
    } catch {
      setOverview(EMPTY);
    } finally {
      setLoading(false);
    }
  };

  const { refresh, refreshing } = useAutoRefresh(fetchOverview, [
    "contracts",
    "engineers",
    "settlements",
    "expenses",
    "machines",
    "investors",
    "products",
    "service-requests",
  ]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchOverview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId]);

  const cards = [
    { label: t("reports.totalContracts"), value: numberFormatter(overview.totalContracts, locale), accent: "bg-blue-50 text-blue-700" },
    { label: t("reports.totalContractValue"), value: overview.contractsWithValue > 0 ? moneyFormatter(overview.totalContractValue, locale) : t("reports.noContractValuesEntered"), accent: "bg-sky-50 text-sky-700" },
    { label: companyId ? `${t("reports.totalEngineers")} (${t("reports.allCompanies")})` : t("reports.totalEngineers"), value: numberFormatter(overview.totalEngineers, locale), accent: "bg-violet-50 text-violet-700" },
    { label: t("reports.treasuryBalance"), value: moneyFormatter(overview.treasuryBalance, locale), accent: "bg-amber-50 text-amber-700" },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div>
          <div className={`flex items-center gap-3 rounded-2xl border px-4 py-3 ${SECTION_THEME.reports.surface} ${SECTION_THEME.reports.border}`}>
            <SectionIcon section="reports" />
            <h1 className="text-xl font-bold sm:text-2xl">{t("reports.title")}</h1>
          </div>
          <p className="mt-1 text-sm text-slate-500">{t("reports.browseReports")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="reports-company" className="text-sm text-slate-600">{t("common.company")}</label>
          <select
            id="reports-company"
            value={companyId}
            onChange={(e) => setCompanyId(e.target.value)}
            className="min-w-[180px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900"
          >
            <option value="">{t("reports.allCompanies")}</option>
            {companies.map((company) => (
              <option key={company.id} value={company.id}>{company.name}</option>
            ))}
          </select>
          <RefreshButton onRefresh={refresh} refreshing={refreshing} />
        </div>
      </div>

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
                <div className="mt-2 text-xl font-bold sm:text-2xl">{card.value}</div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {REPORTS.map((report) => (
              <Link
                key={report.href}
                href={report.href}
                className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition hover:border-blue-300 hover:shadow-md"
              >
                <div className="text-2xl">{report.icon}</div>
                <h3 className="mt-2 text-base font-semibold text-slate-800">{t(report.labelKey)}</h3>
                <p className="mt-1 text-sm text-slate-500">{t(report.descKey)}</p>
              </Link>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
