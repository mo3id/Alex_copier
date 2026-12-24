"use client";

import { formatEgyptDateISO } from "@/lib/datetime";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight, FileText } from "lucide-react";
import { useI18n, type TFn } from "@/i18n/context";
import Pagination from "@/components/Pagination";
import SearchInput, { matchesQuery } from "@/components/SearchInput";
import FilterSelect from "@/components/FilterSelect";
import ExportButton from "@/components/ExportButton";
import TablePrintButton from "@/components/TablePrintButton";
import PrinterLoader from "@/components/PrinterLoader";
import RefreshButton from "@/components/RefreshButton";
import { useAutoRefresh } from "@/hooks/useAutoRefresh";
import { useToast } from "@/components/UIProvider";
import { apiErrorMessage } from "@/lib/api-client";
import {
  NO_COMPANY_TAB,
  UNALLOCATED_TAB,
  balanceForCompanyTab,
  countCustomersByCompanyTab,
  customerCompanyIds,
  isCustomerInCompanyTab,
} from "@/lib/customer-company-tabs";
import { formatNumberAr } from "@/lib/format-number";
import { SectionIcon } from "@/components/design/PageSurface";
import { SECTION_THEME } from "@/components/design/sections";

interface Company { id: string; name: string; nameAr?: string | null; isActive?: boolean }

interface Customer {
  id: string;
  name: string;
  phone: string;
  email: string;
  customerType: string;
  totalDebt: number;
  remainingDebt: number;
  lastPaymentDate: string | null;
  createdAt: string;
  ledgers?: { balance: number; companyId?: string | null }[];
  payments?: { id: string; amount: number; paymentDate: string }[];
  /** Per-company balances from the movements — the same source the statement uses. */
  companyBalances?: { companyId: string | null; balance: number }[];
  /** Debt the movements do not attribute to any company. */
  unallocatedBalance?: number;
}

const TYPE_LABELS = (t: TFn): Record<string, string> => ({ INDIVIDUAL: t("ui.individual"), COMPANY: t("ui.company") });

const matchesCustomer = (
  customer: Customer,
  tab: string,
  search: string,
  typeFilter: string,
  balanceFilter: string,
) => {
  const balance = balanceForCompanyTab(customer, tab);
  return (
    (matchesQuery(customer.name, search) ||
      matchesQuery(customer.email, search) ||
      (Boolean(customer.phone) && customer.phone.includes(search))) &&
    (!typeFilter || customer.customerType === typeFilter) &&
    balance !== 0 &&
    (!balanceFilter || (balanceFilter === "debt" ? balance > 0 : balance < 0))
  );
};

export default function CustomerBalancesPage() {
  const { t, dir, locale } = useI18n();
  const { error: toastError } = useToast();
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [balanceFilter, setBalanceFilter] = useState("");
  const [companyTab, setCompanyTab] = useState("");
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 25;

  const fetchCustomers = async () => {
    try {
      const [customersRes, companiesRes] = await Promise.all([
        fetch("/api/customers?include=payments,companyBalances"),
        fetch("/api/companies"),
      ]);
      const [customersData, companiesData] = await Promise.all([
        customersRes.json(),
        companiesRes.json(),
      ]);
      setCustomers(Array.isArray(customersData) ? customersData : []);
      setCompanies(Array.isArray(companiesData) ? companiesData : []);
    } catch {
      setCustomers([]);
      setCompanies([]);
    } finally {
      setLoading(false);
    }
  };

  const { refresh, refreshing } = useAutoRefresh(fetchCustomers, ["customers", "sales", "payments"]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const activeCompanies = useMemo(() => companies.filter((c) => c.isActive !== false), [companies]);

  const tabOptions = useMemo(
    () => [
      "",
      ...activeCompanies.map((company) => company.id),
      ...(customers.some((customer) => customerCompanyIds(customer).length === 0) ? [NO_COMPANY_TAB] : []),
      ...(customers.some((customer) => Math.abs(customer.unallocatedBalance ?? 0) > 0.005) ? [UNALLOCATED_TAB] : []),
    ],
    [activeCompanies, customers],
  );

  const tabCounts = useMemo(
    () =>
      countCustomersByCompanyTab(
        customers,
        tabOptions,
        (customer, tab) =>
          isCustomerInCompanyTab(customer, tab) &&
          matchesCustomer(customer, tab, search, typeFilter, balanceFilter),
      ),
    [customers, tabOptions, search, typeFilter, balanceFilter],
  );

  const baseFiltered = useMemo(
    () => customers.filter((customer) => matchesCustomer(customer, companyTab, search, typeFilter, balanceFilter)),
    [customers, companyTab, search, typeFilter, balanceFilter],
  );

  const filtered = useMemo(
    () => baseFiltered.filter((customer) => isCustomerInCompanyTab(customer, companyTab)),
    [baseFiltered, companyTab],
  );

  const rowBalance = (customer: Customer) => balanceForCompanyTab(customer, companyTab);

  const stats = useMemo(() => {
    const totals = { debtorsCount: 0, totalDebt: 0, creditCount: 0, totalCredit: 0, net: 0 };
    for (const customer of filtered) {
      const balance = balanceForCompanyTab(customer, companyTab);
      if (balance > 0) {
        totals.debtorsCount += 1;
        totals.totalDebt += balance;
      } else if (balance < 0) {
        totals.creditCount += 1;
        totals.totalCredit += Math.abs(balance);
      }
      totals.net += balance;
    }
    return totals;
  }, [filtered, companyTab]);

  const companyNames = useMemo(
    () => new Map(companies.map((company) => [company.id, company.nameAr || company.name || company.id])),
    [companies],
  );

  const printScopeLabel = !companyTab
    ? t("customers.allCustomers")
    : companyTab === NO_COMPANY_TAB
      ? t("customers.noCompany")
      : companyTab === UNALLOCATED_TAB
        ? t("ui.unallocatedBalance")
        : companyNames.get(companyTab) || companyTab;

  // The balance column shows the selected tab's balance, not the customer's
  // whole debt. Name it so nobody reads a company's share as the total.
  const balanceColumnLabel = !companyTab
    ? t("customers.remaining")
    : companyTab === UNALLOCATED_TAB
      ? t("ui.unallocatedBalance")
      : companyTab === NO_COMPANY_TAB
        ? t("customers.remaining")
        : t("ui.remainingOnTheCompany");

  const statsTotalLabel = !companyTab ? t("customers.statsTotalRemaining") : t("ui.totalP1_2", { p1: balanceColumnLabel });

  const hasActiveFilters = search !== "" || typeFilter !== "" || balanceFilter !== "" || companyTab !== "";

  const selectCompanyTab = (tab: string) => {
    setCompanyTab(tab);
    setPage(1);
  };

  const resetFilters = () => {
    setSearch("");
    setTypeFilter("");
    setBalanceFilter("");
    setCompanyTab("");
    setPage(1);
  };

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paged = useMemo(
    () => filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filtered, safePage],
  );

  const dateFmt = (v: string | null | undefined) =>
    v ? new Date(v).toLocaleDateString(locale === "ar" ? "ar-EG-u-nu-latn" : "en-GB") : "—";

  const openStatement = async (customer: Customer) => {
    try {
      const res = await fetch(`/api/customers/${customer.id}/statement-token`, { method: "POST" });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.token) {
        toastError(apiErrorMessage(data, t));
        return;
      }
      window.open(`${window.location.origin}/s/${encodeURIComponent(data.token)}`, "_blank", "noopener,noreferrer");
    } catch {
      toastError(t("common.error"));
    }
  };

  const getExport = () => ({
    headers: [
      t("customers.name"),
      t("customers.phone"),
      t("customers.type"),
      t("customers.totalDebt"),
      balanceColumnLabel,
      t("customers.lastPayment"),
      t("ui.lastPaymentValue"),
    ],
    rows: filtered.map((c) => [
      c.name,
      c.phone || "",
      TYPE_LABELS(t)[c.customerType] || c.customerType,
      c.totalDebt == null ? "" : String(c.totalDebt),
      String(rowBalance(c)),
      c.lastPaymentDate ? formatEgyptDateISO(c.lastPaymentDate) : "",
      c.payments?.[0]?.amount == null ? "" : String(c.payments[0].amount),
    ]),
  });

  const today = new Date().toLocaleDateString(locale === "ar" ? "ar-EG-u-nu-latn" : "en-GB");

  return (
    <>
      <style>{`
        @media print {
          @page { size: A4 portrait; margin: 10mm 10mm 12mm 10mm; }
          html, body { height: auto !important; overflow: visible !important; }
          body { font-size: 10pt !important; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; background: white !important; }
          .no-print { display: none !important; visibility: hidden !important; }
          * { overflow: visible !important; max-height: none !important; box-shadow: none !important; }
          .print-all { display: block !important; visibility: visible !important; }
          .print-table-wrapper { display: block !important; }
          table { page-break-inside: auto !important; width: 100% !important; border-collapse: collapse !important; }
          thead { display: table-header-group !important; }
          tfoot { display: table-footer-group !important; }
          tr { page-break-inside: avoid !important; page-break-after: auto !important; }
          td, th { page-break-inside: avoid !important; }
        }
      `}</style>

      <div dir={dir} className="space-y-5">
        {/* Top Header Controls (No-Print) */}
        <div className={`no-print flex flex-col gap-3 rounded-2xl border ${SECTION_THEME.receivables.border} ${SECTION_THEME.receivables.surface} p-5 shadow-sm sm:flex-row sm:items-center sm:justify-between`}>
          <div className="flex items-center gap-3">
            <Link
              href="/customers"
              className="inline-flex items-center justify-center rounded-lg border border-gray-300 p-2 text-gray-600 transition hover:bg-gray-50"
              title={t("customers.backToCustomers")}
            >
              <ArrowRight size={18} />
            </Link>
            <div>
              <p className="text-xs font-medium uppercase tracking-[0.2em] text-sky-600">ERP</p>
              <h1 className="mt-1 text-xl font-bold text-slate-900 sm:text-2xl flex items-center gap-2"><SectionIcon section="receivables" size="sm" />
                {t("customers.balancesTitle")}
                <span className="ms-2 text-sm font-medium text-gray-400">({formatNumberAr(filtered.length)})</span>
              </h1>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <RefreshButton onRefresh={refresh} refreshing={refreshing} />
            <TablePrintButton page="customers" title={"أرصدة العملاء"} filename="customer-balances" getRows={getExport} />
            <ExportButton filename="customer-balances" getExport={getExport} columnTypes={["text", "text", "text", "number", "number", "date", "number"]} disabled={filtered.length === 0} />
          </div>
        </div>

        {/* Stats Cards (No-Print on Screen Only) */}
        <div className="no-print grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className={`rounded-xl border ${SECTION_THEME.receivables.surface} ${SECTION_THEME.receivables.border} p-3`}>
            <p className="text-xs font-medium text-slate-600">{t("customers.statsDebtors")}</p>
            <p className="mt-1 text-lg font-bold text-slate-900">
              {t("ui.p1P2Egp_5", { p1: stats.debtorsCount, p2: formatNumberAr(stats.totalDebt) })}
            </p>
          </div>
          <div className={`rounded-xl border ${SECTION_THEME.receivables.surface} ${SECTION_THEME.receivables.border} p-3`}>
            <p className="text-xs font-medium text-slate-600">{t("customers.statsTotalCredit")}</p>
            <p className="mt-1 text-lg font-bold text-slate-900">
              {stats.creditCount > 0 ? t("ui.p1EgpP2", { p1: formatNumberAr(stats.totalCredit), p2: formatNumberAr(stats.creditCount) }) : "—"}
            </p>
          </div>
          <div className={`rounded-xl border ${SECTION_THEME.receivables.surface} ${SECTION_THEME.receivables.border} p-3`}>
            <p className="text-xs font-medium text-slate-600">{statsTotalLabel}</p>
            <p className="mt-1 text-lg font-bold text-slate-900">{t("ui.p1Egp_2", { p1: formatNumberAr(stats.net) })}</p>
          </div>
        </div>

        {/* Search & Filters (No-Print) */}
        <div className="no-print rounded-2xl border border-slate-200 bg-white shadow-sm">
          {loading ? (
            <div role="tablist" aria-busy="true" aria-label={t("customers.companyTabsLabel")} className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 p-3">
              {[0, 1, 2, 3].map((i) => <span key={i} className="h-9 min-w-24 flex-1 animate-pulse rounded-xl bg-slate-100" />)}
              <span className="sr-only">{t("common.loading")}</span>
            </div>
          ) : (
            <div role="tablist" aria-label={t("customers.companyTabsLabel")} className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 p-3">
            <button
              type="button"
              role="tab"
              aria-selected={companyTab === ""}
              onClick={() => selectCompanyTab("")}
              className={`rounded-xl px-3 py-2 text-sm font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${companyTab === "" ? "bg-sky-600 text-white shadow-sm" : "text-slate-600 hover:bg-slate-100"}`}
            >
              {t("customers.allCustomers")} <span className="ms-1 text-xs opacity-80">({formatNumberAr(tabCounts[""] ?? 0)})</span>
            </button>
            {activeCompanies.map((company) => (
              <button
                key={company.id}
                type="button"
                role="tab"
                aria-selected={companyTab === company.id}
                onClick={() => selectCompanyTab(company.id)}
                className={`rounded-xl px-3 py-2 text-sm font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${companyTab === company.id ? "bg-sky-600 text-white shadow-sm" : "text-slate-600 hover:bg-slate-100"}`}
              >
                {company.nameAr || company.name} <span className="ms-1 text-xs opacity-80">({formatNumberAr(tabCounts[company.id] ?? 0)})</span>
              </button>
            ))}
            {(tabCounts[UNALLOCATED_TAB] ?? 0) > 0 || companyTab === UNALLOCATED_TAB ? (
              <button
                type="button"
                role="tab"
                aria-selected={companyTab === UNALLOCATED_TAB}
                onClick={() => selectCompanyTab(UNALLOCATED_TAB)}
                title={t("ui.aDebtRecordedOnThe")}
                className={`rounded-xl px-3 py-2 text-sm font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${companyTab === UNALLOCATED_TAB ? "bg-sky-600 text-white shadow-sm" : "text-slate-600 hover:bg-slate-100"}`}
              >
                {t("ui.unallocatedBalance")} <span className="ms-1 text-xs opacity-80">({formatNumberAr(tabCounts[UNALLOCATED_TAB] ?? 0)})</span>
              </button>
            ) : null}
            {(tabCounts[NO_COMPANY_TAB] ?? 0) > 0 || companyTab === NO_COMPANY_TAB ? (
              <button
                type="button"
                role="tab"
                aria-selected={companyTab === NO_COMPANY_TAB}
                onClick={() => selectCompanyTab(NO_COMPANY_TAB)}
                className={`rounded-xl px-3 py-2 text-sm font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${companyTab === NO_COMPANY_TAB ? "bg-sky-600 text-white shadow-sm" : "text-slate-600 hover:bg-slate-100"}`}
              >
                {t("customers.noCompany")} <span className="ms-1 text-xs opacity-80">({formatNumberAr(tabCounts[NO_COMPANY_TAB] ?? 0)})</span>
              </button>
            ) : null}
            </div>
          )}
          <div className="flex flex-col gap-3 border-b border-slate-200 p-4 md:flex-row md:items-center md:flex-wrap">
            <div className="w-full md:w-80 md:flex-none">
              <SearchInput value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder={t("customers.searchPlaceholder")} />
            </div>
            <FilterSelect
              value={typeFilter}
              onChange={(v) => { setTypeFilter(v); setPage(1); }}
              options={[
                { value: "INDIVIDUAL", label: TYPE_LABELS(t).INDIVIDUAL },
                { value: "COMPANY", label: TYPE_LABELS(t).COMPANY },
              ]}
              allLabel={`${t("customers.typeFilter")} — ${t("common.all")}`}
              className="md:w-44"
            />
            <FilterSelect
              value={balanceFilter}
              onChange={(v) => { setBalanceFilter(v); setPage(1); }}
              options={[
                { value: "debt", label: t("customers.debtorFilter") },
                { value: "credit", label: t("customers.creditorFilter") },
              ]}
              allLabel={`${t("customers.balanceFilter")} — ${t("common.all")}`}
              className="md:w-44"
            />
            {hasActiveFilters && (
              <button onClick={resetFilters} className="text-sm text-gray-500 underline hover:text-gray-700">
                {t("common.resetFilters")}
              </button>
            )}
          </div>
        </div>

        {/* Screen Table (Paginated, Hidden in Print) */}
        <div className="no-print rounded-2xl border border-slate-200 bg-white shadow-sm">
          {loading ? (
            <div className="flex min-h-[320px] w-full items-center justify-center px-4 py-8">
              <PrinterLoader size="md" label={t("common.loading")} />
            </div>
          ) : filtered.length === 0 ? (
            <div className="flex min-h-[200px] items-center justify-center">
              <p className="text-sm text-gray-400">{t("common.noData")}</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px]">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("customers.name")}</th>
                    <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("customers.phone")}</th>
                    <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("customers.totalDebt")}</th>
                    <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{balanceColumnLabel}</th>
                    <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("customers.lastPayment")}</th>
                    <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("common.actions")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200">
                  {paged.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-gray-400">{t("common.noData")}</td>
                    </tr>
                  )}
                  {paged.map((c) => {
                    const balance = rowBalance(c);
                    return (
                      <tr key={c.id} className="hover:bg-gray-50">
                        <td className="px-4 py-3 text-sm font-medium">{c.name}</td>
                        <td className="px-4 py-3 text-sm"><span dir="ltr">{c.phone || "—"}</span></td>
                        <td className="px-4 py-3 text-sm font-medium">
                          {c.totalDebt > 0 ? t("ui.p1Egp", { p1: formatNumberAr(c.totalDebt) }) : "—"}
                        </td>
                        <td className="px-4 py-3 text-sm">
                          {balance > 0 ? (
                            <span className="font-semibold text-red-600">{t("ui.p1Egp_2", { p1: formatNumberAr(balance) })}</span>
                          ) : (
                            <span className="font-semibold text-green-600">
                              <span className="me-1 rounded-full bg-green-100 px-2 py-0.5 text-xs font-bold text-green-700">
                                {t("customers.underAccount")}
                              </span>
                              {t("ui.p1Egp_2", { p1: formatNumberAr(Math.abs(balance)) })}
                            </span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-sm">
                          {c.payments?.[0] ? (
                            <div className="flex flex-col items-start gap-0.5">
                              <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-xs font-bold text-emerald-700 border border-emerald-200/60 shadow-xs">
                                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 shrink-0" />
                                <span>{t("ui.p1Egp_2", { p1: formatNumberAr(c.payments[0].amount) })}</span>
                              </span>
                              <span className="text-[11px] font-medium text-slate-500 tracking-tight ps-1" dir="ltr">
                                {dateFmt(c.payments[0].paymentDate)}
                              </span>
                            </div>
                          ) : c.lastPaymentDate ? (
                            <span className="text-xs font-medium text-slate-500" dir="ltr">{dateFmt(c.lastPaymentDate)}</span>
                          ) : (
                            <span className="text-slate-300 font-medium">—</span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <button
                            onClick={() => openStatement(c)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
                          >
                            <FileText size={14} />{t("statement.openStatement")}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <div>
            <Pagination
              currentPage={safePage}
              totalPages={totalPages}
              onPageChange={setPage}
              totalItems={filtered.length}
              pageSize={PAGE_SIZE}
            />
          </div>
        </div>

        {/* Full Print Report (Prints ALL rows/pages, visible ONLY during print) */}
        <div className="hidden print:block print-all">
          {/* Print Header */}
          <div className="border-b-2 border-slate-900 pb-3 mb-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.2em] text-slate-500">Alex Copier ERP</p>
                <h1 className="text-2xl font-black text-slate-900 mt-0.5">{t("customers.balancesTitle")}</h1>
                <p className="text-xs text-slate-600 mt-1">{t("ui.aFullReportOfCustomer")}</p>
              </div>
              <div className="text-end text-xs text-slate-700 space-y-0.5">
                <p><span className="font-bold">{t("customers.reportDate")}:</span> <span dir="ltr">{today}</span></p>
                <p><span className="font-bold">{t("customers.reportScope")}:</span> {printScopeLabel}</p>
                <p><span className="font-bold">{t("ui.totalCustomers")}</span> {t("ui.p1Customers", { p1: filtered.length })}</p>
              </div>
            </div>

            <div className="mt-3 grid grid-cols-3 gap-2 border-t border-slate-300 pt-2 text-xs font-medium text-slate-800">
              <div className="rounded border border-red-200 bg-red-50/50 p-2">
                <span className="block text-[10px] text-red-600 font-bold">{t("customers.statsDebtors")}</span>
                <span className="text-sm font-bold text-red-700">{t("ui.p1CustomersP2Egp", { p1: formatNumberAr(stats.debtorsCount), p2: formatNumberAr(stats.totalDebt) })}</span>
              </div>
              <div className="rounded border border-green-200 bg-green-50/50 p-2">
                <span className="block text-[10px] text-green-700 font-bold">{t("customers.statsTotalCredit")}</span>
                <span className="text-sm font-bold text-green-800">{t("ui.p1CustomersP2Egp", { p1: formatNumberAr(stats.creditCount), p2: formatNumberAr(stats.totalCredit) })}</span>
              </div>
              <div className="rounded border border-slate-300 bg-slate-50 p-2">
                <span className="block text-[10px] text-slate-600 font-bold">{t("ui.p1Net", { p1: statsTotalLabel })}</span>
                <span className="text-sm font-black text-slate-900">{t("ui.p1Egp_2", { p1: formatNumberAr(stats.net) })}</span>
              </div>
            </div>
          </div>

          {/* Full Table */}
          {filtered.length === 0 ? (
            <p className="text-center py-8 text-sm text-slate-400">{t("common.noData")}</p>
          ) : (
            <div className="print-table-wrapper">
              <table className="w-full text-start border-collapse text-xs">
              <thead>
                <tr className="border-y-2 border-slate-900 bg-slate-100 text-slate-900">
                  <th className="py-2 px-2 text-start font-bold w-8">#</th>
                  <th className="py-2 px-2 text-start font-bold">{t("customers.name")}</th>
                  <th className="py-2 px-2 text-start font-bold">{t("customers.phone")}</th>
                  <th className="py-2 px-2 text-start font-bold">{t("customers.type")}</th>
                  <th className="py-2 px-2 text-end font-bold">{t("customers.totalDebt")}</th>
                  <th className="py-2 px-2 text-end font-bold">{balanceColumnLabel}</th>
                  <th className="py-2 px-2 text-start font-bold">{t("customers.lastPayment")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-gray-400">{t("common.noData")}</td>
                  </tr>
                )}
                {filtered.map((c, idx) => {
                  const balance = rowBalance(c);
                  return (
                    <tr key={c.id} className="border-b border-slate-200">
                      <td className="py-2 px-2 text-slate-400 font-mono text-[10px]">{idx + 1}</td>
                      <td className="py-2 px-2 font-bold text-slate-900">{c.name}</td>
                      <td className="py-2 px-2 font-mono text-slate-600" dir="ltr">{c.phone || "—"}</td>
                      <td className="py-2 px-2 text-slate-600">{TYPE_LABELS(t)[c.customerType] || c.customerType}</td>
                      <td className="py-2 px-2 text-end font-medium text-slate-700">
                        {c.totalDebt > 0 ? t("ui.p1Egp", { p1: formatNumberAr(c.totalDebt) }) : "—"}
                      </td>
                      <td className="py-2 px-2 text-end font-bold">
                        {balance > 0 ? (
                          <span className="text-red-700">{t("ui.p1Egp_2", { p1: formatNumberAr(balance) })}</span>
                        ) : (
                          <span className="text-green-700 font-bold">
                            {t("ui.p1Egp_10", { p1: formatNumberAr(Math.abs(balance)) })}
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-2 text-slate-700">
                        {c.payments?.[0] ? (
                          <div>
                            <span className="font-bold text-emerald-800">{t("ui.p1Egp_2", { p1: formatNumberAr(c.payments[0].amount) })}</span>
                            <span className="text-[10px] text-slate-500 ms-1" dir="ltr">({dateFmt(c.payments[0].paymentDate)})</span>
                          </div>
                        ) : c.lastPaymentDate ? (
                          <span dir="ltr">{dateFmt(c.lastPaymentDate)}</span>
                        ) : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-slate-900 bg-slate-100 font-bold text-slate-900">
                  <td colSpan={4} className="py-2.5 px-2 text-start">{t("ui.grandTotalP1Customers", { p1: formatNumberAr(filtered.length) })}</td>
                  <td className="py-2.5 px-2 text-end">{t("ui.p1Egp_2", { p1: formatNumberAr(filtered.reduce((s, c) => s + (c.totalDebt || 0), 0)) })}</td>
                  <td className="py-2.5 px-2 text-end text-red-700 font-black">{t("ui.p1Egp_2", { p1: formatNumberAr(stats.net) })}</td>
                  <td className="py-2.5 px-2"></td>
                </tr>
              </tfoot>
              </table>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
