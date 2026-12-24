"use client";

import { settlementsForActivityLedger } from "@/lib/report-settlements";
import { useEffect, useState, useMemo, Fragment } from "react";
import { useI18n, type TFn } from "@/i18n/context";
import { useToast } from "@/components/UIProvider";
import PrinterLoader from "@/components/PrinterLoader";
import { DateTimeCell } from "@/components/DateTimeCell";
import { ArrowLeft, ArrowDownRight, ArrowUpRight, Printer } from "lucide-react";
import { useParams, useRouter } from "next/navigation";
import RefreshButton from "@/components/RefreshButton";
import { useAutoRefresh } from "@/hooks/useAutoRefresh";
import { formatEgyptDateISO } from "@/lib/datetime";
import { formatNumberAr, signPrefixAr } from "@/lib/format-number";
import { buildPrintTable, printHtmlDocument } from "@/lib/print-document";
import { SectionIcon } from "@/components/design/PageSurface";
import { SECTION_THEME } from "@/components/design/sections";

interface ReportData {
  company: {
    id: string;
    name: string;
    nameAr: string | null;
  };
  sales: {
    total: number;
    count: number;
    byPaymentMethod: Record<string, number>;
    orders: Array<{
      id: string;
      total: number;
      discount: number;
      paymentMethod: string;
      paymentStatus: string;
      orderDate: string;
      createdAt: string;
      customer?: { name: string };
      items?: Array<{ product?: { name: string }; quantity: number; unitPrice: number }>;
    }>;
  };
  purchases: {
    total: number;
    count: number;
    orders: Array<{
      id: string;
      total: number;
      orderDate: string;
      createdAt: string;
      supplier?: { name: string };
      items?: Array<{ product?: { name: string }; quantity: number; unitPrice: number }>;
    }>;
  };
  expenses: {
    total: number;
    byCategory: Record<string, number>;
    items: Array<{
      id: string;
      date: string;
      category: string;
      description: string;
      amount: number;
    }>;
  };
  settlements: {
    total: number;
    pending: number;
    count: number;
    items: Array<{
      id: string;
      createdAt: string;
      amount: number;
      status: string;
      direction?: string;
      collector?: { name: string };
    }>;
  };
  returns: {
    total: number;
    count: number;
    items: Array<{
      id: string;
      createdAt: string;
      total: number;
      reason: string;
      type: string;
      customer?: { name: string };
      supplier?: { name: string };
    }>;
  };
  netProfit: number;
  incomeStatement: {
    salesRevenue: number;
    salesTax: number;
    grossSales?: number;
    costOfGoodsSold: number;
    grossProfit: number;
    purchasesCost: number;
    purchaseShippingCost: number;
    salesReturns: number;
    purchaseReturns: number;
    expenses: number;
    settlementsCollected: number;
    payrollCost: number;
    netProfit: number;
  };
  cashPosition: {
    cashIn: number;
    cashOut: number;
    netCash: number;
    settlementsVerified: number;
    cashFromSales: number;
    treasuryReceipts?: number;
    expenses: number;
    cashForPurchases: number;
    salariesPaid: number;
    advancesDisbursed: number;
    loansDisbursed: number;
    treasuryPayments?: number;
    transfersIn?: number;
    transfersOut?: number;
  };
  treasury?: {
    ownBalance: number;
    totalIn: number;
    totalOut: number;
    netFlow: number;
    transactions?: Array<{
      id: string;
      voucherNumber: string;
      voucherType: string;
      direction: "IN" | "OUT";
      amount: number;
      transactionDate: string;
      description: string;
      partyType: string;
      expenseId?: string | null;
      settlementId?: string | null;
      customer?: { name: string } | null;
      supplier?: { name: string } | null;
      employee?: { fullName: string; fullNameAr: string | null } | null;
      investor?: { name: string } | null;
      contract?: { contractNumber: string } | null;
    }>;
  };
  customerDebt: {
    total: number;
    details: Array<{
      customerId: string;
      customerName: string;
      phone: string | null;
      balance: number;
    }>;
  };
  hr: {
    headcount: number;
    payrollCost: number;
    totals: {
      gross: number;
      deductions: number;
      net: number;
      bonuses: number;
      penalties: number;
      advancesRecovered: number;
      loansRecovered: number;
      companyInsurance: number;
      tax: number;
      employerCost: number;
      paid: number;
    };
    runs: Array<{
      id: string;
      month: number;
      year: number;
      status: string;
      employeeCount: number;
      totalGross: number;
      totalDeductions: number;
      totalNet: number;
      totalCompanyInsurance: number;
      totalBonuses: number;
      totalPenalties: number;
      totalAdvances: number;
      totalLoanInstallments: number;
      totalTax: number;
      employerCost: number;
      totalPaid: number;
      disbursedAt: string | null;
      disbursementMethod: string | null;
    }>;
    employees: Array<{
      employeeId: string;
      code: string;
      name: string;
      nameAr: string | null;
      department: string | null;
      jobTitle: string | null;
      gross: number;
      deductions: number;
      net: number;
      employerCost: number;
      bonuses: number;
      penalties: number;
      advances: number;
      loans: number;
      runs: number;
    }>;
    advances: {
      total: number;
      pending: number;
      disbursed: number;
      count: number;
      items: Array<{
        id: string;
        employeeId: string;
        employeeName: string;
        amount: number;
        status: string;
        requestDate: string;
        disbursedAt: string | null;
        reason: string;
      }>;
    };
    loans: {
      total: number;
      outstanding: number;
      disbursed: number;
      count: number;
      items: Array<{
        id: string;
        employeeId: string;
        employeeName: string;
        totalAmount: number;
        monthlyAmount: number;
        installmentCount: number;
        status: string;
        startDate: string;
        disbursedAt: string | null;
        reason: string;
      }>;
    };
    bonuses: {
      total: number;
      count: number;
      items: Array<{
        id: string;
        employeeId: string;
        employeeName: string;
        title: string;
        amount: number;
        status: string;
        targetMonth: number;
        targetYear: number;
      }>;
    };
    penalties: {
      total: number;
      count: number;
      items: Array<{
        id: string;
        employeeId: string;
        employeeName: string;
        title: string;
        amount: number;
        status: string;
        targetMonth: number;
        targetYear: number;
        reason: string;
      }>;
    };
  };
  monthlyData: Array<{
    month: string;
    sales: number;
    purchases: number;
    expenses: number;
    settlements: number;
  }>;
}

const moneyFormatter = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "EGP",
  maximumFractionDigits: 0,
});

type LedgerEntry = {
  id: string;
  kind: "SALE" | "PURCHASE" | "EXPENSE" | "SETTLEMENT" | "SALE_RETURN" | "PURCHASE_RETURN" | "TREASURY";
  direction: "IN" | "OUT";
  date: string;
  label: string;
  detail: string;
  amount: number;
};

const STATUS_BADGE: Record<string, string> = {
  INITIAL: "bg-yellow-100 text-yellow-700",
  VERIFIED: "bg-green-100 text-green-700",
  PAID: "bg-green-100 text-green-700",
  PENDING: "bg-yellow-100 text-yellow-700",
  OVERDUE: "bg-red-100 text-red-700",
  DRAFT: "bg-gray-100 text-gray-600",
  CONFIRMED: "bg-blue-100 text-blue-700",
  RECEIVED: "bg-green-100 text-green-700",
  CANCELLED: "bg-red-100 text-red-600",
  PARTIAL: "bg-yellow-100 text-yellow-700",
  CREDIT: "bg-purple-100 text-purple-700",
  CASH: "bg-emerald-100 text-emerald-700",
  APPROVED: "bg-blue-100 text-blue-700",
  DEDUCTING: "bg-purple-100 text-purple-700",
  COMPLETED: "bg-green-100 text-green-700",
  REJECTED: "bg-red-100 text-red-700",
  LOCKED: "bg-indigo-100 text-indigo-700",
  CALCULATED: "bg-sky-100 text-sky-700",
  DISBURSED: "bg-teal-100 text-teal-700",
  ACTIVE: "bg-emerald-100 text-emerald-700",
  PAUSED: "bg-amber-100 text-amber-700",
  POSTPONED: "bg-amber-100 text-amber-700",
};

const statusBadge = (status: string, t: TFn) => {
  const s = (status || "").toUpperCase();
  const cls = STATUS_BADGE[s] ?? "bg-gray-100 text-gray-600";
  const labels: Record<string, string> = {
    INITIAL: t("ui.initial"),
    VERIFIED: t("ui.verified"),
    PAID: t("ui.paid_2"),
    PENDING: t("ui.pending_2"),
    OVERDUE: t("ui.overdue"),
    DRAFT: t("ui.draft"),
    CONFIRMED: t("ui.confirmed"),
    RECEIVED: t("ui.received"),
    CANCELLED: t("ui.cancelled_3"),
    PARTIAL: t("ui.partial"),
    CREDIT: t("ui.credit_2"),
    CASH: t("ui.cash_4"),
    APPROVED: t("ui.approved_2"),
    DEDUCTING: t("ui.beingDeducted_2"),
    COMPLETED: t("ui.completed"),
    REJECTED: t("ui.rejected"),
    LOCKED: t("ui.locked"),
    CALCULATED: t("ui.calculated"),
    DISBURSED: t("ui.disbursed"),
    ACTIVE: t("ui.active"),
    PAUSED: t("ui.paused"),
    POSTPONED: t("ui.postponed"),
  };
  return (
    <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${cls}`}>
      {labels[s] ?? status}
    </span>
  );
};

const SubtotalRow = ({ label, value, colSpan, color }: { label: string; value: number; colSpan: number; color?: string }) => (
  <tr className="border-t-2 border-slate-300 bg-slate-50 font-bold">
    <td colSpan={colSpan} className="px-4 py-3 text-sm text-start">
      {label}
    </td>
    <td className={`px-4 py-3 text-sm text-end ${color ?? ""}`}>
      {moneyFormatter.format(value)}
    </td>
  </tr>
);

export default function CompanyReportPage() {
  const { dir, t, locale } = useI18n();
  const { error: toastError } = useToast();
  const params = useParams();
  const router = useRouter();
  const id = params.id as string;

  // "Today" and the first of the month are read in Egypt time, so the server
  // and the browser compute the same range. Using UTC here made the server
  // render one day (or one month) ahead of the browser, which React reports
  // as a hydration mismatch, and it sent the report the wrong start date.
  const todayISO = formatEgyptDateISO(new Date());
  const monthStartISO = `${todayISO.slice(0, 7)}-01`;

  /**
   * The report as paper. `window.print()` printed the screen — the app header,
   * the cards, the empty grey space under them — instead of the report (B7).
   * The figures below are the same ones on screen, in the same order.
   */
  const printReport = async () => {
    if (!report) return;
    const ar = locale !== "en";
    const money = (n: number) => formatNumberAr(Number(n) || 0);
    const statement = report.incomeStatement;
    const rows: string[][] = [
      [ar ? "إيرادات المبيعات" : "Sales revenue", money(statement.salesRevenue)],
      [ar ? "مردودات المبيعات" : "Sales returns", money(-Math.abs(statement.salesReturns))],
      [ar ? "تكلفة المبيعات" : "Cost of goods sold", money(-Math.abs(statement.costOfGoodsSold))],
      [ar ? "إجمالي الربح" : "Gross profit", money(statement.grossProfit)],
      [ar ? "المصروفات" : "Expenses", money(-Math.abs(statement.expenses))],
      [ar ? "تكلفة الرواتب" : "Payroll cost", money(-Math.abs(statement.payrollCost))],
      [ar ? "صافي الربح" : "Net profit", money(statement.netProfit)],
      [ar ? "النقدية الداخلة" : "Cash in", money(report.cashPosition.cashIn)],
      [ar ? "النقدية الخارجة" : "Cash out", money(report.cashPosition.cashOut)],
      [ar ? "صافي النقدية" : "Net cash", money(report.cashPosition.netCash)],
    ];
    const company = report.company.nameAr || report.company.name;
    await printHtmlDocument(
      buildPrintTable(
        ar ? `تقرير مالي — ${company}` : `Financial report — ${company}`,
        [ar ? "البيان" : "Line", ar ? "المبلغ (ج.م)" : "Amount (EGP)"],
        rows,
        locale,
        [
          { label: ar ? "الشركة" : "Company", value: company },
          { label: ar ? "من" : "From", value: from },
          { label: ar ? "إلى" : "To", value: to },
          { label: ar ? "عدد الفواتير" : "Invoices", value: String(report.sales.count) },
          { label: ar ? "عدد المشتريات" : "Purchases", value: String(report.purchases.count) },
        ],
      ),
      t("ui.financialReport"),
    );
  };

  const [from, setFrom] = useState(monthStartISO);
  const [to, setTo] = useState(todayISO);
  const [report, setReport] = useState<ReportData | null>(null);
  const [loading, setLoading] = useState(true);
  const [expandedOrders, setExpandedOrders] = useState<Set<string>>(new Set());
  const [activeTab, setActiveTab] = useState<"ledger" | "details" | "hr">("ledger");

  const toggleOrder = (orderId: string) => {
    setExpandedOrders((prev) => {
      const next = new Set(prev);
      if (next.has(orderId)) next.delete(orderId);
      else next.add(orderId);
      return next;
    });
  };

  const fetchReport = () => {
    setLoading(true);
    const qs = new URLSearchParams({ from, to });
    fetch(`/api/companies/${id}/report?${qs}`)
      .then((r) => {
        if (!r.ok) throw new Error("Failed");
        return r.json();
      })
      .then((data) => setReport(data))
      .catch(() => {
        toastError(t("ui.anErrorOccurredWhileLoading_2"));
        setReport(null);
      })
      .finally(() => setLoading(false));
  };

  const { refresh, refreshing } = useAutoRefresh(fetchReport, [
    "sales", "purchases", "settlements", "expenses", "returns", "companies", "treasury",
  ]);

  // Mount goes through `refresh`, the same entry point the RefreshButton and
  // the event bus use, so there is only one fetch path to reason about.
  useEffect(() => {
    refresh();
    // Re-fetch when the company being reported on changes.
  }, [id, refresh]);

  const salesTotal = useMemo(
    () => report?.sales?.total ?? 0,
    [report],
  );
  const purchasesTotal = useMemo(
    () => report?.purchases?.total ?? 0,
    [report],
  );
  const expensesTotal = useMemo(
    () => report?.expenses?.total ?? 0,
    [report],
  );
  const settlementsTotal = useMemo(
    () => report?.settlements?.total ?? 0,
    [report],
  );
  const returnsTotal = useMemo(
    () => report?.returns?.total ?? 0,
    [report],
  );
  const salesOrders = useMemo(() => report?.sales?.orders ?? [], [report]);
  const purchaseOrders = useMemo(() => report?.purchases?.orders ?? [], [report]);
  const expenseItems = useMemo(() => report?.expenses?.items ?? [], [report]);
  const settlementItems = useMemo(() => report?.settlements?.items ?? [], [report]);
  const returnItems = useMemo(() => report?.returns?.items ?? [], [report]);

  const ledger = useMemo<LedgerEntry[]>(() => {
    if (!report) return [];
    const rows: LedgerEntry[] = [];

    for (const o of report.sales.orders ?? []) {
      rows.push({
        id: `sale-${o.id}`,
        kind: "SALE",
        direction: "IN",
        date: o.createdAt || o.orderDate,
        label: t("navigation.sales"),
        detail: o.customer?.name || o.id.slice(0, 8),
        amount: o.total || 0,
      });
    }
    for (const o of report.purchases.orders ?? []) {
      rows.push({
        id: `purchase-${o.id}`,
        kind: "PURCHASE",
        direction: "OUT",
        date: o.createdAt || o.orderDate,
        label: t("navigation.purchases"),
        detail: o.supplier?.name || o.id.slice(0, 8),
        amount: o.total || 0,
      });
    }
    for (const e of report.expenses.items ?? []) {
      rows.push({
        id: `expense-${e.id}`,
        kind: "EXPENSE",
        direction: "OUT",
        date: e.date,
        label: t("finance.expenses"),
        detail: [e.category, e.description].filter(Boolean).join(" — "),
        amount: e.amount || 0,
      });
    }
    for (const s of settlementsForActivityLedger(report.settlements.items)) {
      const outgoing = s.direction === "SUBTRACTION";
      rows.push({
        id: `settlement-${s.id}`,
        kind: "SETTLEMENT",
        direction: outgoing ? "OUT" : "IN",
        date: s.createdAt,
        label: t("navigation.settlements"),
        detail: s.status === "VERIFIED"
          ? `${s.collector?.name || "—"} · ${t("settlements.verified")}`
          : s.collector?.name || "—",
        amount: s.amount || 0,
      });
    }
    for (const r of report.returns.items ?? []) {
      const saleReturn = r.type === "SALE_RETURN";
      rows.push({
        id: `return-${r.id}`,
        kind: saleReturn ? "SALE_RETURN" : "PURCHASE_RETURN",
        direction: saleReturn ? "OUT" : "IN",
        date: r.createdAt,
        label: saleReturn ? t("reports.salesReturn") : t("reports.purchaseReturn"),
        detail: r.customer?.name || r.supplier?.name || r.reason || "—",
        amount: r.total || 0,
      });
    }
    for (const tx of report.treasury?.transactions ?? []) {
      if (tx.expenseId || tx.settlementId) continue;
      const party =
        tx.customer?.name ||
        tx.supplier?.name ||
        tx.employee?.fullNameAr ||
        tx.employee?.fullName ||
        tx.investor?.name ||
        (tx.contract ? t("ui.contractP1", { p1: tx.contract.contractNumber }) : "");
      rows.push({
        id: `treasury-${tx.id}`,
        kind: "TREASURY",
        direction: tx.direction,
        date: tx.transactionDate,
        label: tx.direction === "IN" ? t("ui.treasuryReceiptVoucher") : t("ui.treasuryPaymentVoucher"),
        detail: [tx.voucherNumber, party, tx.description].filter(Boolean).join(" — "),
        amount: tx.amount || 0,
      });
    }

    return rows.sort(
      (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime(),
    );
  }, [report, t]);

  return (
    <>
      <style>{`
        @media print {
          @page { size: A4; margin: 15mm; }
          body { font-size: 11pt !important; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
          .no-print { display: none !important; }
          * { overflow: visible !important; max-height: none !important; }
          table { page-break-inside: auto; width: 100% !important; }
          tr { page-break-inside: avoid; }
          thead { display: table-header-group; }
          tfoot { display: table-row-group; }
          .print-break { page-break-before: always; }
          div { break-inside: avoid; }
        }
      `}</style>

      <div dir={dir} className="space-y-6">
        <div className="no-print flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <button
              onClick={() => router.push("/companies")}
              className="inline-flex items-center justify-center rounded-lg border border-gray-300 p-2 text-gray-600 transition hover:bg-gray-50"
            >
              <ArrowLeft size={18} />
            </button>
            <div>
              <div className="flex items-center gap-3">
                <SectionIcon section="companyTreasury" size="sm" />
              <h1 className="mt-1 text-xl font-bold text-slate-900 sm:text-2xl">
                {report?.company?.nameAr || report?.company?.name || t("ui.financialReport")}
              </h1>
              </div>
              <p className="text-sm text-gray-500">{t("ui.financialReportP1ToP2", { p1: from, p2: to })}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <RefreshButton onRefresh={refresh} refreshing={refreshing} />
            <button
              onClick={() => void printReport()}
              disabled={!report}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-sky-700 disabled:opacity-50"
            >
              <Printer size={16} />
              {t("ui.print")}
            </button>
          </div>
        </div>

        <div className="no-print flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="space-y-1.5">
            <label htmlFor="fromDate" className="block text-sm font-medium text-slate-700">{t("ui.fromDate")}</label>
            <input id="fromDate"
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className="rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="toDate" className="block text-sm font-medium text-slate-700">{t("ui.toDate")}</label>
            <input id="toDate"
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <button
            onClick={fetchReport}
            disabled={loading}
            className="inline-flex items-center justify-center rounded-lg bg-blue-600 px-5 py-2 text-sm font-medium text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {loading ? t("ui.loading") : t("ui.showTheReport")}
          </button>
        </div>

        {loading ? (
          <div role="tablist" aria-busy="true" className="no-print flex gap-2 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-sm">
            {[0, 1, 2].map((i) => <span key={i} className="h-10 flex-1 animate-pulse rounded-xl bg-slate-100" />)}
            <span className="sr-only">{t("ui.loading")}</span>
          </div>
        ) : (
          <div className="no-print flex gap-2 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-sm" role="tablist">
          {([
            { id: "ledger", label: t("reports.activityLedger") },
            { id: "details", label: t("reports.detailedReport") },
            { id: "hr", label: t("reports.hr.title") },
          ] as const).map((tb) => (
            <button
              key={tb.id}
              role="tab"
              aria-selected={activeTab === tb.id}
              onClick={() => setActiveTab(tb.id)}
              className={`flex-1 rounded-xl px-4 py-2.5 text-sm font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${activeTab === tb.id ? "bg-sky-600 text-white shadow-sm" : "text-slate-600 hover:bg-slate-100"}`}
            >
              {tb.label}
            </button>
          ))}
          </div>
        )}

        {loading ? (
          <div className="flex min-h-[240px] items-center justify-center rounded-2xl border border-slate-200 bg-white shadow-sm">
            <PrinterLoader size="md" label={t("ui.loadingTheReport")} />
          </div>
        ) : report ? (
          activeTab === "ledger" ? (
            <LedgerTable ledger={ledger} t={t} cashIn={report.treasury?.totalIn ?? 0} cashOut={report.treasury?.totalOut ?? 0} />
          ) : activeTab === "hr" ? (
            <HrSection report={report} t={t} />
          ) : (
          <>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm border-r-4 border-green-500">
                <div className="flex items-center gap-2">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-green-100 text-green-600">💰</div>
                  <p className="text-sm text-gray-500">إجمالي المبيعات (شامل ضريبة القيمة المضافة)</p>
                </div>
                <p className="mt-2 text-2xl font-bold text-green-600">{moneyFormatter.format(salesTotal)}</p>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm border-r-4 border-blue-500">
                <div className="flex items-center gap-2">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-100 text-blue-600">📦</div>
                  <p className="text-sm text-gray-500">المشتريات (تدخل المخزون ولا تُحمّل على الربح)</p>
                </div>
                <p className="mt-2 text-2xl font-bold text-blue-600">{moneyFormatter.format(purchasesTotal)}</p>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm border-r-4 border-orange-500">
                <div className="flex items-center gap-2">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-orange-100 text-orange-600">📋</div>
                  <p className="text-sm text-gray-500">{t("ui.expenses_2")}</p>
                </div>
                <p className="mt-2 text-2xl font-bold text-orange-600">{moneyFormatter.format(expensesTotal)}</p>
              </div>
              <div className={`rounded-2xl border border-slate-200 bg-white p-5 shadow-sm border-r-4 ${report.netProfit >= 0 ? "border-green-500" : "border-red-500"}`}>
                <div className="flex items-center gap-2">
                  <div className={`flex h-10 w-10 items-center justify-center rounded-xl ${report.netProfit >= 0 ? "bg-green-100 text-green-600" : "bg-red-100 text-red-600"}`}>
                    {report.netProfit >= 0 ? "📈" : "📉"}
                  </div>
                  <p className="text-sm text-gray-500">{t("ui.netProfitLoss")}</p>
                </div>
                <p className={`mt-2 text-2xl font-bold ${report.netProfit >= 0 ? "text-green-600" : "text-red-600"}`}>
                  {moneyFormatter.format(report.netProfit)}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 print-break">
              <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
                <div className="border-b border-slate-200 bg-slate-50 px-5 py-3">
                  <h2 className="text-lg font-bold text-slate-900">{t("ui.incomeStatement")}</h2>
                </div>
                <table className="w-full">
                  <tbody>
                    <tr className="border-b border-gray-100">
                      <td className="px-5 py-3 text-sm text-gray-600">إيراد المبيعات (بدون ضريبة)</td>
                      <td className="px-5 py-3 text-sm font-bold text-green-700 text-end">{moneyFormatter.format(report.incomeStatement.salesRevenue)}</td>
                    </tr>
                    <tr className="border-b border-gray-100">
                      <td className="px-5 py-3 text-sm text-gray-500">ضريبة القيمة المضافة المحصّلة (تُورَّد للمصلحة وليست إيرادًا)</td>
                      <td className="px-5 py-3 text-sm font-semibold text-slate-500 text-end">{moneyFormatter.format(report.incomeStatement.salesTax ?? 0)}</td>
                    </tr>
                    <tr className="border-b border-gray-100">
                      <td className="px-5 py-3 text-sm text-gray-600">تكلفة البضاعة المباعة</td>
                      <td className="px-5 py-3 text-sm font-bold text-blue-700 text-end">{moneyFormatter.format(-report.incomeStatement.costOfGoodsSold)}</td>
                    </tr>
                    {report.incomeStatement.purchaseShippingCost > 0 && (
                      <tr className="border-b border-gray-100">
                        <td className="px-5 py-3 text-sm text-gray-600">شحن المشتريات (ضمن التكلفة)</td>
                        <td className="px-5 py-3 text-sm font-bold text-blue-700 text-end">{moneyFormatter.format(-report.incomeStatement.purchaseShippingCost)}</td>
                      </tr>
                    )}
                    {report.incomeStatement.salesReturns > 0 && (
                      <tr className="border-b border-gray-100">
                        <td className="px-5 py-3 text-sm text-gray-600">{t("ui.salesReturns")}</td>
                        <td className="px-5 py-3 text-sm font-bold text-red-700 text-end">{moneyFormatter.format(-report.incomeStatement.salesReturns)}</td>
                      </tr>
                    )}
                    <tr className="border-t border-b border-slate-200 bg-slate-50/60">
                      <td className="px-5 py-3 text-sm font-bold text-slate-800">ربح إجمالي (بعد تكلفة البضاعة)</td>
                      <td className={`px-5 py-3 text-sm font-bold text-end ${report.incomeStatement.grossProfit >= 0 ? "text-green-700" : "text-red-600"}`}>{moneyFormatter.format(report.incomeStatement.grossProfit)}</td>
                    </tr>
                    {report.incomeStatement.settlementsCollected !== 0 && (
                      <tr className="border-b border-gray-100">
                        <td className="px-5 py-3 text-sm text-gray-600">{t("ui.settlementsNet")}</td>
                        <td className={`px-5 py-3 text-sm font-bold text-end ${report.incomeStatement.settlementsCollected >= 0 ? "text-green-700" : "text-red-600"}`}>{moneyFormatter.format(report.incomeStatement.settlementsCollected)}</td>
                      </tr>
                    )}
                    <tr className="border-b border-gray-100">
                      <td className="px-5 py-3 text-sm text-gray-600">{t("ui.expenses_2")}</td>
                      <td className="px-5 py-3 text-sm font-bold text-orange-700 text-end">{moneyFormatter.format(-report.incomeStatement.expenses)}</td>
                    </tr>
                    {report.incomeStatement.payrollCost > 0 && (
                      <tr className="border-b border-gray-100">
                        <td className="px-5 py-3 text-sm text-gray-600">{t("reports.hr.payrollCost")}</td>
                        <td className="px-5 py-3 text-sm font-bold text-purple-700 text-end">{moneyFormatter.format(-report.incomeStatement.payrollCost)}</td>
                      </tr>
                    )}
                    <tr className="border-t-2 border-slate-300 bg-slate-50 font-bold">
                      <td className="px-5 py-3 text-sm">{t("ui.netProfitLoss")}</td>
                      <td className={`px-5 py-3 text-sm text-end ${report.incomeStatement.netProfit >= 0 ? "text-green-700" : "text-red-600"}`}>
                        {moneyFormatter.format(report.incomeStatement.netProfit)}
                      </td>
                    </tr>
                  </tbody>
                </table>
                <p className="border-t border-slate-100 px-5 py-3 text-xs leading-6 text-gray-500">
                  المشتريات خلال الفترة {moneyFormatter.format(report.incomeStatement.purchasesCost)} — تُسجَّل في المخزون، ولا تصبح مصروفًا إلا عند بيع البضاعة (تكلفة البضاعة المباعة). لهذا لا تُطرح من الربح هنا.
                </p>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
                <div className="border-b border-slate-200 bg-slate-50 px-5 py-3">
                  <h2 className="text-lg font-bold text-slate-900">{t("ui.cashPosition")}</h2>
                </div>
                <p className="px-5 pt-3 text-xs font-semibold tracking-wide text-gray-400">{t("ui.cashInflows")}</p>
                <table className="w-full">
                  <tbody>
                    <tr className="border-b border-gray-100">
                      <td className="px-5 py-2 text-sm text-gray-600">{t("ui.customerPaymentsApprovedCollections")}</td>
                      <td className="px-5 py-2 text-sm font-bold text-green-700 text-end">{moneyFormatter.format(report.cashPosition.settlementsVerified)}</td>
                    </tr>
                    <tr className="border-b border-gray-100">
                      <td className="px-5 py-2 text-sm text-gray-600">{t("ui.cashFromSales")}</td>
                      <td className="px-5 py-2 text-sm font-bold text-green-700 text-end">{moneyFormatter.format(report.cashPosition.cashFromSales)}</td>
                    </tr>
                    {(report.cashPosition.treasuryReceipts ?? 0) > 0 && (
                      <tr className="border-b border-gray-100">
                        <td className="px-5 py-2 text-sm text-gray-600">{t("ui.otherTreasuryReceiptsContractsCustomers")}</td>
                        <td className="px-5 py-2 text-sm font-bold text-green-700 text-end">{moneyFormatter.format(report.cashPosition.treasuryReceipts ?? 0)}</td>
                      </tr>
                    )}
                    {(report.cashPosition.transfersIn ?? 0) !== 0 && (
                      <tr className="border-b border-gray-100">
                        <td className="px-5 py-2 text-sm text-gray-600">{t("ui.transfersFromMainTreasury")}</td>
                        <td className="px-5 py-2 text-sm font-bold text-green-700 text-end">{moneyFormatter.format(report.cashPosition.transfersIn ?? 0)}</td>
                      </tr>
                    )}
                    <tr className="border-b border-gray-100">
                      <td className="px-5 py-2 text-sm font-semibold text-gray-700">{t("ui.total_4")}</td>
                      <td className="px-5 py-2 text-sm font-bold text-green-700 text-end">{moneyFormatter.format(report.cashPosition.cashIn)}</td>
                    </tr>
                  </tbody>
                </table>
                <p className="px-5 pt-4 text-xs font-semibold tracking-wide text-gray-400">{t("ui.cashOutflows")}</p>
                <table className="w-full">
                  <tbody>
                    <tr className="border-b border-gray-100">
                      <td className="px-5 py-2 text-sm text-gray-600">{t("ui.cashExpenses")}</td>
                      <td className="px-5 py-2 text-sm font-bold text-orange-700 text-end">{moneyFormatter.format(-report.cashPosition.expenses)}</td>
                    </tr>
                    <tr className="border-b border-gray-100">
                      <td className="px-5 py-2 text-sm text-gray-600">{t("ui.cashPurchasesReceived")}</td>
                      <td className="px-5 py-2 text-sm font-bold text-orange-700 text-end">{moneyFormatter.format(-report.cashPosition.cashForPurchases)}</td>
                    </tr>
                    {report.cashPosition.salariesPaid > 0 && (
                      <tr className="border-b border-gray-100">
                        <td className="px-5 py-2 text-sm text-gray-600">{t("reports.hr.salariesPaid")}</td>
                        <td className="px-5 py-2 text-sm font-bold text-orange-700 text-end">{moneyFormatter.format(-report.cashPosition.salariesPaid)}</td>
                      </tr>
                    )}
                    {report.cashPosition.advancesDisbursed > 0 && (
                      <tr className="border-b border-gray-100">
                        <td className="px-5 py-2 text-sm text-gray-600">{t("reports.hr.advances")}</td>
                        <td className="px-5 py-2 text-sm font-bold text-orange-700 text-end">{moneyFormatter.format(-report.cashPosition.advancesDisbursed)}</td>
                      </tr>
                    )}
                    {report.cashPosition.loansDisbursed > 0 && (
                      <tr className="border-b border-gray-100">
                        <td className="px-5 py-2 text-sm text-gray-600">{t("reports.hr.loans")}</td>
                        <td className="px-5 py-2 text-sm font-bold text-orange-700 text-end">{moneyFormatter.format(-report.cashPosition.loansDisbursed)}</td>
                      </tr>
                    )}
                    {(report.cashPosition.treasuryPayments ?? 0) > 0 && (
                      <tr className="border-b border-gray-100">
                        <td className="px-5 py-2 text-sm text-gray-600">{t("ui.treasuryPaymentsSuppliersCustomersInvestors")}</td>
                        <td className="px-5 py-2 text-sm font-bold text-orange-700 text-end">{moneyFormatter.format(-(report.cashPosition.treasuryPayments ?? 0))}</td>
                      </tr>
                    )}
                    {(report.cashPosition.transfersOut ?? 0) !== 0 && (
                      <tr className="border-b border-gray-100">
                        <td className="px-5 py-2 text-sm text-gray-600">{t("ui.transfersToMainTreasury")}</td>
                        <td className="px-5 py-2 text-sm font-bold text-orange-700 text-end">{moneyFormatter.format(-(report.cashPosition.transfersOut ?? 0))}</td>
                      </tr>
                    )}
                    <tr className="border-b border-gray-100">
                      <td className="px-5 py-2 text-sm font-semibold text-gray-700">{t("ui.totalOut")}</td>
                      <td className="px-5 py-2 text-sm font-bold text-orange-700 text-end">{moneyFormatter.format(-report.cashPosition.cashOut)}</td>
                    </tr>
                  </tbody>
                </table>
                <div className="flex items-center justify-between border-t-2 border-slate-300 bg-slate-50 px-5 py-3">
                  <span className="text-sm font-bold">{t("ui.netCashFlow")}</span>
                  <span className={`text-sm font-bold ${report.cashPosition.netCash >= 0 ? "text-green-700" : "text-red-600"}`}>
                    {moneyFormatter.format(report.cashPosition.netCash)}
                  </span>
                </div>
              </div>
            </div>

            {report.customerDebt && report.customerDebt.total > 0 && (
              <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
                <div className="border-b border-slate-200 bg-slate-50 px-5 py-3 flex items-center justify-between">
                  <h2 className="text-lg font-bold text-slate-900">{t("ui.amountsDueFromCustomers")}</h2>
                  <span className="text-sm font-bold text-amber-600">{moneyFormatter.format(report.customerDebt.total)}</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[500px]">
                    <thead>
                      <tr className="bg-slate-50">
                        <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("ui.customer_2")}</th>
                        <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("ui.phone")}</th>
                        <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("ui.amountDue")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.customerDebt.details.map((row) => (
                        <tr key={row.customerId} className="border-t border-gray-100 hover:bg-slate-50/50">
                          <td className="px-4 py-3 text-sm font-medium">{row.customerName}</td>
                          <td className="px-4 py-3 text-sm text-end" dir="ltr">{row.phone || "—"}</td>
                          <td className="px-4 py-3 text-sm font-bold text-amber-600">{moneyFormatter.format(row.balance)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <SubtotalRow label={t("ui.totalDueFromCustomers")} value={report.customerDebt.total} colSpan={2} color="text-amber-600" />
                    </tfoot>
                  </table>
                </div>
              </div>
            )}

            <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="border-b border-slate-200 px-5 py-3">
                <h2 className="text-lg font-bold text-slate-900">{t("ui.sales")}</h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[700px]">
                  <thead>
                    <tr className="bg-slate-50">
                      <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("ui.date")}</th>
                      <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("ui.orderNumber")}</th>
                      <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("ui.customer_2")}</th>
                      <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("ui.paymentMethod")}</th>
                      <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("ui.total_5")}</th>
                      <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("ui.paymentStatus_2")}</th>
                      <th className="px-4 py-3"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {salesOrders.map((row) => {
                      const expanded = expandedOrders.has(row.id);
                      const items = row.items ?? [];
                      return (
                        <Fragment key={row.id}>
                          <tr
                            onClick={() => (items.length ? toggleOrder(row.id) : undefined)}
                            className={`border-t border-gray-100 ${items.length ? "cursor-pointer hover:bg-slate-50/50" : ""}`}
                          >
                            <td className="px-4 py-3 text-sm"><DateTimeCell value={row.orderDate || row.createdAt} /></td>
                            <td className="px-4 py-3 text-sm font-medium">{row.id.slice(0, 8)}</td>
                            <td className="px-4 py-3 text-sm">{row.customer?.name || "—"}</td>
                            <td className="px-4 py-3 text-sm">{statusBadge(row.paymentMethod, t)}</td>
                            <td className="px-4 py-3 text-sm font-bold text-green-700">{moneyFormatter.format(row.total)}</td>
                            <td className="px-4 py-3 text-sm">{statusBadge(row.paymentStatus, t)}</td>
                            <td className="px-4 py-3 text-sm">
                              {items.length > 0 && (
                                <span className="text-slate-400">{expanded ? "▲" : "▼"}</span>
                              )}
                            </td>
                          </tr>
                          {expanded && items.length > 0 && (
                            <tr className="border-t border-gray-100 bg-slate-50/60">
                              <td colSpan={7} className="px-6 py-3">
                                <table className="w-full min-w-[500px]">
                                  <thead>
                                    <tr>
                                      <th className="px-3 py-1.5 text-start text-xs font-medium text-gray-400">{t("ui.product")}</th>
                                      <th className="px-3 py-1.5 text-start text-xs font-medium text-gray-400">{t("ui.quantity")}</th>
                                      <th className="px-3 py-1.5 text-start text-xs font-medium text-gray-400">{t("ui.unitPrice")}</th>
                                      <th className="px-3 py-1.5 text-start text-xs font-medium text-gray-400">{t("ui.total_5")}</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {items.map((it, idx) => (
                                      <tr key={idx} className="border-t border-gray-100">
                                        <td className="px-3 py-1.5 text-sm">{it.product?.name || "—"}</td>
                                        <td className="px-3 py-1.5 text-sm">{it.quantity}</td>
                                        <td className="px-3 py-1.5 text-sm">{moneyFormatter.format(it.unitPrice)}</td>
                                        <td className="px-3 py-1.5 text-sm font-bold">{moneyFormatter.format(it.quantity * it.unitPrice)}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                    {salesOrders.length === 0 && (
                      <tr>
                        <td colSpan={7} className="px-4 py-8 text-center text-gray-400">{t("ui.noData")}</td>
                      </tr>
                    )}
                  </tbody>
                  {salesOrders.length > 0 && (
                    <tfoot>
                      <SubtotalRow label={t("ui.totalSales")} value={salesTotal} colSpan={6} color="text-green-700" />
                    </tfoot>
                  )}
                </table>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="border-b border-slate-200 px-5 py-3">
                <h2 className="text-lg font-bold text-slate-900">{t("ui.purchases")}</h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[600px]">
                  <thead>
                    <tr className="bg-slate-50">
                      <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("ui.date")}</th>
                      <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("ui.orderNumber")}</th>
                      <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("ui.supplier_2")}</th>
                      <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("ui.total_5")}</th>
                      <th className="px-4 py-3"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {purchaseOrders.map((row) => {
                      const expanded = expandedOrders.has(row.id);
                      const items = row.items ?? [];
                      return (
                        <Fragment key={row.id}>
                          <tr
                            onClick={() => (items.length ? toggleOrder(row.id) : undefined)}
                            className={`border-t border-gray-100 ${items.length ? "cursor-pointer hover:bg-slate-50/50" : ""}`}
                          >
                            <td className="px-4 py-3 text-sm"><DateTimeCell value={row.orderDate || row.createdAt} /></td>
                            <td className="px-4 py-3 text-sm font-medium">{row.id.slice(0, 8)}</td>
                            <td className="px-4 py-3 text-sm">{row.supplier?.name || "—"}</td>
                            <td className="px-4 py-3 text-sm font-bold text-blue-700">{moneyFormatter.format(row.total)}</td>
                            <td className="px-4 py-3 text-sm">
                              {items.length > 0 && (
                                <span className="text-slate-400">{expanded ? "▲" : "▼"}</span>
                              )}
                            </td>
                          </tr>
                          {expanded && items.length > 0 && (
                            <tr className="border-t border-gray-100 bg-slate-50/60">
                              <td colSpan={5} className="px-6 py-3">
                                <table className="w-full min-w-[500px]">
                                  <thead>
                                    <tr>
                                      <th className="px-3 py-1.5 text-start text-xs font-medium text-gray-400">{t("ui.product")}</th>
                                      <th className="px-3 py-1.5 text-start text-xs font-medium text-gray-400">{t("ui.quantity")}</th>
                                      <th className="px-3 py-1.5 text-start text-xs font-medium text-gray-400">{t("ui.unitPrice")}</th>
                                      <th className="px-3 py-1.5 text-start text-xs font-medium text-gray-400">{t("ui.total_5")}</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {items.map((it, idx) => (
                                      <tr key={idx} className="border-t border-gray-100">
                                        <td className="px-3 py-1.5 text-sm">{it.product?.name || "—"}</td>
                                        <td className="px-3 py-1.5 text-sm">{it.quantity}</td>
                                        <td className="px-3 py-1.5 text-sm">{moneyFormatter.format(it.unitPrice)}</td>
                                        <td className="px-3 py-1.5 text-sm font-bold">{moneyFormatter.format(it.quantity * it.unitPrice)}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                    {purchaseOrders.length === 0 && (
                      <tr>
                        <td colSpan={5} className="px-4 py-8 text-center text-gray-400">{t("ui.noData")}</td>
                      </tr>
                    )}
                  </tbody>
                  {purchaseOrders.length > 0 && (
                    <tfoot>
                       <SubtotalRow label={t("ui.totalPurchases")} value={purchasesTotal} colSpan={4} color="text-blue-700" />
                    </tfoot>
                  )}
                </table>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="border-b border-slate-200 px-5 py-3">
                <h2 className="text-lg font-bold text-slate-900">{t("ui.expenses_2")}</h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[500px]">
                  <thead>
                    <tr className="bg-slate-50">
                      <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("ui.date")}</th>
                      <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("ui.category")}</th>
                      <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("ui.description_3")}</th>
                      <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("ui.amount")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {expenseItems.map((row) => (
                      <tr key={row.id} className="border-t border-gray-100 hover:bg-slate-50/50">
                        <td className="px-4 py-3 text-sm"><DateTimeCell value={row.date} /></td>
                        <td className="px-4 py-3 text-sm font-medium">{row.category}</td>
                        <td className="px-4 py-3 text-sm">{row.description}</td>
                        <td className="px-4 py-3 text-sm font-bold text-orange-700">{moneyFormatter.format(row.amount)}</td>
                      </tr>
                    ))}
                    {expenseItems.length === 0 && (
                      <tr>
                        <td colSpan={4} className="px-4 py-8 text-center text-gray-400">{t("ui.noData")}</td>
                      </tr>
                    )}
                  </tbody>
                   {expenseItems.length > 0 && (
                    <tfoot>
                      <SubtotalRow label={t("ui.totalExpenses")} value={expensesTotal} colSpan={3} color="text-orange-700" />
                    </tfoot>
                  )}
                </table>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="border-b border-slate-200 px-5 py-3">
                <h2 className="text-lg font-bold text-slate-900">{t("ui.settlements")}</h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[550px]">
                  <thead>
                    <tr className="bg-slate-50">
                      <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("ui.date")}</th>
                      <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("ui.settlementNumber")}</th>
                      <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("ui.amount")}</th>
                      <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("ui.collected")}</th>
                      <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("ui.status")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {settlementItems.map((row) => (
                      <tr key={row.id} className="border-t border-gray-100 hover:bg-slate-50/50">
                        <td className="px-4 py-3 text-sm"><DateTimeCell value={row.createdAt} /></td>
                        <td className="px-4 py-3 text-sm font-medium">{row.id.slice(0, 8)}</td>
                        <td className={`px-4 py-3 text-sm font-bold ${row.direction === "SUBTRACTION" ? "text-red-600" : "text-purple-700"}`}>{signPrefixAr(row.amount, row.direction === "SUBTRACTION" ? "−" : "+")}{moneyFormatter.format(row.amount)}</td>
                        <td className="px-4 py-3 text-sm">{row.collector?.name || "—"}</td>
                        <td className="px-4 py-3 text-sm">{statusBadge(row.status, t)}</td>
                      </tr>
                    ))}
                    {settlementItems.length === 0 && (
                      <tr>
                        <td colSpan={5} className="px-4 py-8 text-center text-gray-400">{t("ui.noData")}</td>
                      </tr>
                    )}
                  </tbody>
                  {settlementItems.length > 0 && (
                    <tfoot>
                      <SubtotalRow label={t("ui.totalSettlements")} value={settlementsTotal} colSpan={3} color="text-purple-700" />
                    </tfoot>
                  )}
                </table>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="border-b border-slate-200 px-5 py-3">
                <h2 className="text-lg font-bold text-slate-900">{t("ui.returns")}</h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[600px]">
                  <thead>
                    <tr className="bg-slate-50">
                      <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("ui.date")}</th>
                      <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("ui.type")}</th>
                      <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("ui.counterparty")}</th>
                      <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("ui.total_5")}</th>
                      <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("ui.reason_2")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {returnItems.map((row) => (
                      <tr key={row.id} className="border-t border-gray-100 hover:bg-slate-50/50">
                        <td className="px-4 py-3 text-sm"><DateTimeCell value={row.createdAt} /></td>
                        <td className="px-4 py-3 text-sm">
                          {row.type === "PURCHASE_RETURN" ? (
                            <span className="inline-flex rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-medium text-blue-700">{t("ui.purchaseReturn")}</span>
                          ) : (
                            <span className="inline-flex rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-medium text-red-700">{t("ui.salesReturn")}</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-sm">{row.customer?.name || row.supplier?.name || "—"}</td>
                        <td className="px-4 py-3 text-sm font-bold text-red-700">{moneyFormatter.format(row.total)}</td>
                        <td className="px-4 py-3 text-sm">{row.reason}</td>
                      </tr>
                    ))}
                    {returnItems.length === 0 && (
                      <tr>
                        <td colSpan={5} className="px-4 py-8 text-center text-gray-400">{t("ui.noData")}</td>
                      </tr>
                    )}
                  </tbody>
                  {returnItems.length > 0 && (
                    <tfoot>
                      <SubtotalRow label={t("ui.totalReturns")} value={returnsTotal} colSpan={4} color="text-red-700" />
                    </tfoot>
                  )}
                </table>
              </div>
            </div>
          </>
          )
        ) : (
          <div className="flex min-h-[200px] items-center justify-center rounded-2xl border border-slate-200 bg-white shadow-sm">
            <p className="text-gray-400">{t("ui.noData")}</p>
          </div>
        )}
      </div>
    </>
  );
}

const LEDGER_BADGE: Record<LedgerEntry["kind"], { cls: string; labelKey: string }> = {
  SALE: { cls: "bg-green-100 text-green-700", labelKey: "navigation.sales" },
  PURCHASE: { cls: "bg-blue-100 text-blue-700", labelKey: "navigation.purchases" },
  EXPENSE: { cls: "bg-orange-100 text-orange-700", labelKey: "finance.expenses" },
  SETTLEMENT: { cls: "bg-purple-100 text-purple-700", labelKey: "navigation.settlements" },
  SALE_RETURN: { cls: "bg-red-100 text-red-700", labelKey: "reports.salesReturn" },
  PURCHASE_RETURN: { cls: "bg-emerald-100 text-emerald-700", labelKey: "reports.purchaseReturn" },
  TREASURY: { cls: "bg-sky-100 text-sky-700", labelKey: "navigation.treasury" },
};

function LedgerTable({
  ledger,
  t,
  cashIn,
  cashOut,
}: {
  ledger: LedgerEntry[];
  t: (key: string) => string;
  cashIn: number;
  cashOut: number;
}) {
  // The footer totals the activity list, so they include a credit sale and an
  // unpaid purchase. The flow cards are cash, so they count treasury vouchers
  // only: adding the two kinds together made «صافي التدفق» disagree with the
  // treasury screen (900 against 1,400 on the same day).
  const totalIn = ledger.filter((r) => r.direction === "IN").reduce((s, r) => s + r.amount, 0);
  const totalOut = ledger.filter((r) => r.direction === "OUT").reduce((s, r) => s + r.amount, 0);
  // The flow cards are the treasury's own numbers, exactly as the treasury
  // screen counts them. Recomputing them from the activity list missed every
  // voucher whose row is listed as an expense or a sale (the 100 expense made
  // the cards read 1,200 while the treasury said 1,100).
  const net = cashIn - cashOut;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-green-200 bg-green-50 p-5 shadow-sm">
          <div className="flex items-center gap-2">
            <ArrowDownRight className="text-green-600" size={18} />
            <p className="text-sm font-medium text-green-700">{t("reports.totalIn")}</p>
          </div>
          <p className="mt-2 text-2xl font-bold text-green-700">{moneyFormatter.format(cashIn)}</p>
        </div>
        <div className="rounded-2xl border border-red-200 bg-red-50 p-5 shadow-sm">
          <div className="flex items-center gap-2">
            <ArrowUpRight className="text-red-600" size={18} />
            <p className="text-sm font-medium text-red-700">{t("reports.totalOut")}</p>
          </div>
          <p className="mt-2 text-2xl font-bold text-red-700">{moneyFormatter.format(cashOut)}</p>
        </div>
        <div className={`rounded-2xl border p-5 shadow-sm ${net >= 0 ? "border-emerald-200 bg-emerald-50" : "border-red-200 bg-red-50"}`}>
          <p className={`text-sm font-medium ${net >= 0 ? "text-emerald-700" : "text-red-700"}`}>{t("reports.netFlow")}</p>
          <p className={`mt-2 text-2xl font-bold ${net >= 0 ? "text-emerald-700" : "text-red-700"}`}>
            {moneyFormatter.format(net)}
          </p>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-3">
          <h2 className="text-lg font-bold text-slate-900">{t("reports.activityLedger")}</h2>
          <p className="text-sm text-gray-500">
            {t("pagination.showing")} {formatNumberAr(ledger.length)} {t("pagination.of")}
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px]">
            <thead>
              <tr className="bg-slate-50">
                <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("common.date")}</th>
                <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("reports.type")}</th>
                <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("reports.description")}</th>
                <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("reports.in")}</th>
                <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("reports.out")}</th>
              </tr>
            </thead>
            <tbody>
              {ledger.map((row) => {
                const badge = LEDGER_BADGE[row.kind];
                return (
                  <tr key={row.id} className="border-t border-gray-100 hover:bg-slate-50/60">
                    <td className="px-4 py-3 text-sm whitespace-nowrap">
                      <DateTimeCell value={row.date} />
                    </td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${badge.cls}`}>
                        {row.kind === "TREASURY" ? row.label : t(badge.labelKey)}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-sm text-slate-700">{row.detail}</td>
                    <td className="px-4 py-3 text-sm font-bold text-green-700">
                      {row.direction === "IN" ? moneyFormatter.format(row.amount) : ""}
                    </td>
                    <td className="px-4 py-3 text-sm font-bold text-red-700">
                      {row.direction === "OUT" ? moneyFormatter.format(row.amount) : ""}
                    </td>
                  </tr>
                );
              })}
              {ledger.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-gray-400">{t("ui.noData")}</td>
                </tr>
              )}
            </tbody>
            {ledger.length > 0 && (
              <tfoot>
                <tr className="border-t-2 border-slate-300 bg-slate-50 font-bold">
                  <td colSpan={3} className="px-4 py-3 text-sm text-start">{t("ui.total_3")}</td>
                  <td className="px-4 py-3 text-sm text-end text-green-700">{moneyFormatter.format(totalIn)}</td>
                  <td className="px-4 py-3 text-sm text-end text-red-700">{moneyFormatter.format(totalOut)}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </div>
  );
}

/**
 * The HR part of the company report: what the staff cost the company and what
 * the payroll, advances, loans, bonuses and penalties did to the books.
 */
function HrSection({ report, t }: { report: ReportData; t: (key: string) => string }) {
  const hr = report.hr;

  if (!hr) {
    return (
      <div className="flex min-h-[200px] items-center justify-center rounded-2xl border border-slate-200 bg-white shadow-sm">
        <p className="text-gray-400">{t("reports.hr.noData")}</p>
      </div>
    );
  }

  const cards: Array<{ label: string; value: number; tone: string }> = [
    { label: t("reports.hr.headcount"), value: hr.headcount, tone: "text-slate-900" },
    { label: t("reports.hr.gross"), value: hr.totals.gross, tone: "text-green-600" },
    { label: t("reports.hr.deductions"), value: hr.totals.deductions, tone: "text-red-600" },
    { label: t("reports.hr.net"), value: hr.totals.net, tone: "text-blue-600" },
    { label: t("reports.hr.employerCost"), value: hr.totals.employerCost, tone: "text-purple-600" },
    // The paid card reads the same runs the table shows, not the treasury
    // movement: a salary paid from another account still belongs here.
    { label: t("reports.hr.salariesPaid"), value: hr.totals.paid, tone: "text-orange-600" },
  ];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-6">
        {cards.map((card) => (
          <div key={card.label} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-xs font-medium text-gray-500">{card.label}</p>
            <p className={`mt-1 text-xl font-bold ${card.tone}`}>
              {card.label === t("reports.hr.headcount")
                ? formatNumberAr(card.value)
                : moneyFormatter.format(card.value)}
            </p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-200 bg-slate-50 px-5 py-3">
            <h2 className="text-lg font-bold text-slate-900">{t("reports.hr.payrollRuns")}</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px]">
              <thead>
                <tr className="bg-slate-50">
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("reports.hr.period")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("reports.hr.employees")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("reports.hr.gross")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("reports.hr.net")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("reports.hr.employerCost")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("reports.hr.disbursed")}</th>
                </tr>
              </thead>
              <tbody>
                {hr.runs.map((run) => (
                  <tr key={run.id} className="border-t border-gray-100 hover:bg-slate-50/60">
                    <td className="px-4 py-3 text-sm font-medium whitespace-nowrap">
                      {run.month}/{run.year}
                    </td>
                    <td className="px-4 py-3 text-sm">{run.employeeCount}</td>
                    <td className="px-4 py-3 text-sm text-green-700">{moneyFormatter.format(run.totalGross)}</td>
                    <td className="px-4 py-3 text-sm text-blue-700">{moneyFormatter.format(run.totalNet)}</td>
                    <td className="px-4 py-3 text-sm font-bold text-purple-700">{moneyFormatter.format(run.employerCost)}</td>
                    <td className="px-4 py-3 text-sm">
                      {run.disbursedAt ? (
                        <span className="text-orange-700">{moneyFormatter.format(run.totalPaid)}</span>
                      ) : (
                        <span className="text-gray-400">—</span>
                      )}
                    </td>
                  </tr>
                ))}
                {hr.runs.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-gray-400">{t("reports.hr.noData")}</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-200 bg-slate-50 px-5 py-3">
            <h2 className="text-lg font-bold text-slate-900">{t("reports.hr.employeePayroll")}</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px]">
              <thead>
                <tr className="bg-slate-50">
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("reports.hr.employee")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("reports.hr.department")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("reports.hr.gross")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("reports.hr.deductions")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("reports.hr.net")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("reports.hr.employerCost")}</th>
                </tr>
              </thead>
              <tbody>
                {hr.employees.map((emp) => (
                  <tr key={emp.employeeId} className="border-t border-gray-100 hover:bg-slate-50/60">
                    <td className="px-4 py-3 text-sm font-medium">
                      {emp.nameAr || emp.name}
                      <span className="block text-xs text-gray-400">{emp.code}</span>
                    </td>
                    <td className="px-4 py-3 text-sm text-gray-600">{emp.department || "—"}</td>
                    <td className="px-4 py-3 text-sm text-green-700">{moneyFormatter.format(emp.gross)}</td>
                    <td className="px-4 py-3 text-sm text-red-600">{moneyFormatter.format(emp.deductions)}</td>
                    <td className="px-4 py-3 text-sm font-bold text-blue-700">{moneyFormatter.format(emp.net)}</td>
                    <td className="px-4 py-3 text-sm font-bold text-purple-700">{moneyFormatter.format(emp.employerCost)}</td>
                  </tr>
                ))}
                {hr.employees.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-gray-400">{t("reports.hr.noData")}</td>
                  </tr>
                )}
              </tbody>
              {hr.employees.length > 0 && (
                <tfoot>
                  <SubtotalRow
                    label={t("reports.hr.total")}
                    value={hr.totals.employerCost}
                    colSpan={5}
                    color="text-purple-700"
                  />
                </tfoot>
              )}
            </table>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-medium text-gray-500">{t("reports.hr.advances")}</p>
          <p className="mt-1 text-xl font-bold text-amber-600">{moneyFormatter.format(hr.advances.total)}</p>
          <p className="mt-1 text-xs text-gray-500">
            {t("reports.hr.pending")}: {moneyFormatter.format(hr.advances.pending)} · {t("reports.hr.disbursed")}: {moneyFormatter.format(hr.advances.disbursed)}
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-medium text-gray-500">{t("reports.hr.loans")}</p>
          <p className="mt-1 text-xl font-bold text-amber-600">{moneyFormatter.format(hr.loans.total)}</p>
          <p className="mt-1 text-xs text-gray-500">
            {t("reports.hr.outstanding")}: {moneyFormatter.format(hr.loans.outstanding)} · {t("reports.hr.disbursed")}: {moneyFormatter.format(hr.loans.disbursed)}
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-medium text-gray-500">{t("reports.hr.bonuses")}</p>
          <p className="mt-1 text-xl font-bold text-green-600">{moneyFormatter.format(hr.bonuses.total)}</p>
          <p className="mt-1 text-xs text-gray-500">{t("reports.hr.count")}: {hr.bonuses.count}</p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-medium text-gray-500">{t("reports.hr.penalties")}</p>
          <p className="mt-1 text-xl font-bold text-red-600">{moneyFormatter.format(hr.penalties.total)}</p>
          <p className="mt-1 text-xs text-gray-500">{t("reports.hr.count")}: {hr.penalties.count}</p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-200 bg-slate-50 px-5 py-3">
            <h2 className="text-lg font-bold text-slate-900">{t("reports.hr.advances")}</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px]">
              <thead>
                <tr className="bg-slate-50">
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("reports.hr.employee")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("reports.hr.status")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("reports.hr.disbursedAt")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("reports.hr.amount")}</th>
                </tr>
              </thead>
              <tbody>
                {hr.advances.items.map((row) => (
                  <tr key={row.id} className="border-t border-gray-100 hover:bg-slate-50/60">
                    <td className="px-4 py-3 text-sm font-medium">{row.employeeName}</td>
                    <td className="px-4 py-3 text-sm">{statusBadge(row.status, t)}</td>
                    <td className="px-4 py-3 text-sm">
                      {row.disbursedAt ? (
                        <DateTimeCell value={row.disbursedAt} />
                      ) : (
                        <span className="text-gray-400">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-sm font-bold text-amber-600">{moneyFormatter.format(row.amount)}</td>
                  </tr>
                ))}
                {hr.advances.items.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-4 py-8 text-center text-gray-400">{t("reports.hr.noData")}</td>
                  </tr>
                )}
              </tbody>
              {hr.advances.items.length > 0 && (
                <tfoot>
                  <SubtotalRow
                    label={t("reports.hr.total")}
                    value={hr.advances.total}
                    colSpan={3}
                    color="text-amber-600"
                  />
                </tfoot>
              )}
            </table>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-200 bg-slate-50 px-5 py-3">
            <h2 className="text-lg font-bold text-slate-900">{t("reports.hr.loans")}</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px]">
              <thead>
                <tr className="bg-slate-50">
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("reports.hr.employee")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("reports.hr.status")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("reports.hr.disbursedAt")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("reports.hr.amount")}</th>
                </tr>
              </thead>
              <tbody>
                {hr.loans.items.map((row) => (
                  <tr key={row.id} className="border-t border-gray-100 hover:bg-slate-50/60">
                    <td className="px-4 py-3 text-sm font-medium">{row.employeeName}</td>
                    <td className="px-4 py-3 text-sm">{statusBadge(row.status, t)}</td>
                    <td className="px-4 py-3 text-sm">
                      {row.disbursedAt ? (
                        <DateTimeCell value={row.disbursedAt} />
                      ) : (
                        <span className="text-gray-400">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-sm font-bold text-amber-600">{moneyFormatter.format(row.totalAmount)}</td>
                  </tr>
                ))}
                {hr.loans.items.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-4 py-8 text-center text-gray-400">{t("reports.hr.noData")}</td>
                  </tr>
                )}
              </tbody>
              {hr.loans.items.length > 0 && (
                <tfoot>
                  <SubtotalRow
                    label={t("reports.hr.total")}
                    value={hr.loans.total}
                    colSpan={3}
                    color="text-amber-600"
                  />
                </tfoot>
              )}
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
