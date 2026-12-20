import { esc } from "@/lib/html-escape";
import { getEgyptMonth, getEgyptYear } from "@/lib/datetime";
import {
  printDate,
  printInteger,
  printLabels,
  printMoney,
  printNumber,
  printText,
  renderPrintDocument,
  type PrintCell,
  type PrintColumn,
  type PrintCompany,
  type PrintLang,
  type PrintMetaField,
  type PrintSummaryField,
} from "@/lib/print-layout";

export interface InvestorStatementInput {
  id: string;
  name: string;
  companyId?: string | null;
  companyName?: string | null;
  investedAmount: number;
  monthlyProfit: number;
  isActive?: boolean;
  createdAt?: string | Date;
  updatedAt?: string | Date;
}

export interface InvestorDistributionLite {
  id: string;
  investorId?: string;
  amount: number;
  paidAt?: string | Date | null;
  createdAt: string | Date;
  cycle?: {
    id: string;
    cycleDate?: string | Date | null;
    notes?: string | null;
  } | null;
}

export interface InvestorTreasuryTxLite {
  id: string;
  voucherNumber: string;
  voucherType: string;
  direction: "IN" | "OUT" | string;
  amount: number;
  transactionDate: string | Date;
  description: string;
  status?: string;
  reversedTransactionId?: string | null;
  treasuryId?: string | null;
  treasury?: { id: string; name: string; type?: string } | null;
  createdAt?: string | Date;
}

export interface InvestorStatementEntry {
  kind: "PROFIT" | "PAYMENT" | "CAPITAL_IN";
  id: string;
  date: string;
  docNumber: string;
  docType: string;
  label: string;
  debit: number; // مدين (منصرف للمستثمر)
  credit: number; // دائن (ربح مستحق للمستثمر)
  runningBalance: number; // الرصيد التراكمي المستحق للمستثمر
  treasuryId?: string | null;
  treasuryName?: string | null;
  editable?: boolean;
  deletable?: boolean;
  isAutoMonthly?: boolean;
}

/**
 * The current month's profit position for one investor. The agreed monthly
 * profit is what the month owes him; the payments made inside the same month are
 * what he already took; the difference is what is still his for this month.
 */
export interface InvestorStatementMonth {
  year: number;
  month: number;
  /** The fixed monthly amount agreed for this month (الربح الشهري). */
  entitlement: number;
  /** What is still owed from the months before this one (ترحيل الباقي). */
  carriedOver: number;
  /** carriedOver + entitlement: what the investor is owed right now. */
  totalDue: number;
  /** Payments made inside this month. */
  paid: number;
  /** totalDue - paid: what is still his for this month. */
  remaining: number;
}

export interface InvestorStatement {
  investorId: string;
  investorName: string;
  companyName?: string | null;
  investedAmount: number;
  monthlyProfit: number;
  month: InvestorStatementMonth;
  entries: InvestorStatementEntry[];
  profitsCount: number;
  paymentsCount: number;
  totalProfits: number; // إجمالي الأرباح المستحقة (دائن)
  totalPaid: number; // إجمالي الدفعات المصروفة (مدين)
  totalCapitalDeposited: number; // إيداعات / تمويلات واردة للخزينة
  balance: number; // صافي المتبقي من الأرباح للمستثمر (دائن)
  lastPaymentDate: string | null;
  lastPaymentAmount: number | null;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function toIsoDate(value: string | Date | null | undefined, fallback = new Date()): string {
  if (!value) return fallback.toISOString();
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? fallback.toISOString() : d.toISOString();
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function activeNonReversedInvestorTxs<
  T extends { id: string; status?: string; reversedTransactionId?: string | null },
>(rows: T[]): T[] {
  const posted = rows.filter((r) => !r.status || r.status === "POSTED");
  const reversedTargets = new Set(
    posted.map((r) => r.reversedTransactionId).filter((id): id is string => Boolean(id)),
  );
  return posted.filter((r) => !r.reversedTransactionId && !reversedTargets.has(r.id));
}

/**
 * Builds the canonical chronological ledger & profit balance for an investor.
 *
 * Accrued profits ("دائن"):
 * - Every explicit `InvestorDistribution` row recorded for the investor.
 * - Plus automatic monthly profit accruals (`investor.monthlyProfit`) for each
 *   active calendar month from `investor.createdAt` through `asOfDate` that
 *   does not already have an explicit distribution record (preventing double-counting).
 *
 * Payments ("مدين"):
 * - Every active (non-reversed, POSTED) `OUT` TreasuryTransaction linked to the investor.
 *
 * Capital/funding deposits (`IN` TreasuryTransactions) are shown in the ledger for
 * visibility and summed in `totalCapitalDeposited`, without altering the payable
 * profit balance.
 */
export function buildInvestorStatement(
  investor: InvestorStatementInput,
  distributions: InvestorDistributionLite[] = [],
  treasuryTransactions: InvestorTreasuryTxLite[] = [],
  asOfDate: Date = new Date(),
  /** The language of the labels this builds: the figures and the names are the
   *  same in both, only the words around them change. */
  locale: string = "ar",
): InvestorStatement {
  const isEn = locale === "en";
  const rawEntries: Array<Omit<InvestorStatementEntry, "runningBalance"> & { sortOrder: number }> = [];
  const explicitMonthKeys = new Set<string>();

  for (const dist of distributions) {
    const amount = round2(Number(dist.amount) || 0);
    if (amount <= 0) continue;
    const rawDate = dist.cycle?.cycleDate || dist.createdAt;
    const isoDate = toIsoDate(rawDate, asOfDate);
    const parsed = new Date(isoDate);
    const y = getEgyptYear(parsed);
    const m = getEgyptMonth(parsed);
    explicitMonthKeys.add(`${y}-${pad2(m)}`);

    const noteSuffix = dist.cycle?.notes?.trim() ? ` — ${dist.cycle.notes.trim()}` : "";
    rawEntries.push({
      kind: "PROFIT",
      id: dist.id,
      date: isoDate,
      docNumber: `DIST-${y}/${pad2(m)}`,
      docType: "توزيع أرباح",
      label: `${isEn ? "Profit accrued for" : "استحقاق أرباح شهر"} ${m}/${y}${noteSuffix}`,
      debit: 0,
      credit: amount,
      editable: false,
      deletable: true,
      isAutoMonthly: false,
      sortOrder: 0,
    });
  }

  const monthlyProfit = round2(Number(investor.monthlyProfit) || 0);
  if (monthlyProfit > 0) {
    const startRaw = investor.createdAt ? new Date(investor.createdAt) : asOfDate;
    const startDate = Number.isNaN(startRaw.getTime()) ? asOfDate : startRaw;
    const endRaw =
      investor.isActive === false && investor.updatedAt ? new Date(investor.updatedAt) : asOfDate;
    const endDate = Number.isNaN(endRaw.getTime()) ? asOfDate : endRaw;

    const startYear = getEgyptYear(startDate);
    const startMonth = getEgyptMonth(startDate);
    const endYear = getEgyptYear(endDate);
    const endMonth = getEgyptMonth(endDate);

    let curY = startYear;
    let curM = startMonth;
    let guard = 0;

    while ((curY < endYear || (curY === endYear && curM <= endMonth)) && guard < 240) {
      guard++;
      const key = `${curY}-${pad2(curM)}`;
      if (!explicitMonthKeys.has(key)) {
        const isCreationMonth = curY === startYear && curM === startMonth;
        const entryDate = isCreationMonth
          ? toIsoDate(startDate, asOfDate)
          : `${curY}-${pad2(curM)}-01T00:00:00.000Z`;
        rawEntries.push({
          kind: "PROFIT",
          id: `monthly-${key}`,
          date: entryDate,
          docNumber: `${curY}/${pad2(curM)}`,
          docType: "ربح شهري مستحق",
          label: `${isEn ? "Monthly profit due for" : "الربح الشهري المستحق — شهر"} ${curM}/${curY}`,
          debit: 0,
          credit: monthlyProfit,
          editable: false,
          deletable: false,
          isAutoMonthly: true,
          sortOrder: 0,
        });
      }
      curM++;
      if (curM > 12) {
        curM = 1;
        curY++;
      }
    }
  }

  const activeTxs = activeNonReversedInvestorTxs(treasuryTransactions);
  let totalCapitalDeposited = 0;
  const asOfYear = getEgyptYear(asOfDate);
  const asOfMonth = getEgyptMonth(asOfDate);

  for (const tx of activeTxs) {
    const amount = round2(Number(tx.amount) || 0);
    if (amount <= 0) continue;
    const isoDate = toIsoDate(tx.transactionDate || tx.createdAt, asOfDate);

    if (tx.direction === "OUT" || tx.voucherType === "PAYMENT") {
      rawEntries.push({
        kind: "PAYMENT",
        id: tx.id,
        date: isoDate,
        docNumber: tx.voucherNumber || "—",
        docType: "دفعة أرباح",
        label: tx.description || `${isEn ? "Profit payment to" : "صرف دفعة أرباح للمستثمر"} ${investor.name}`,
        debit: amount,
        credit: 0,
        treasuryId: tx.treasuryId ?? tx.treasury?.id ?? null,
        treasuryName: tx.treasury?.name ?? null,
        editable: true,
        deletable: true,
        sortOrder: 1,
      });
    } else if (tx.direction === "IN" || tx.voucherType === "RECEIPT") {
      totalCapitalDeposited = round2(totalCapitalDeposited + amount);
      rawEntries.push({
        kind: "CAPITAL_IN",
        id: tx.id,
        date: isoDate,
        docNumber: tx.voucherNumber || "—",
        docType: "إيداع / تمويل",
        label: `${tx.description || (isEn ? "Investor deposit in the treasury" : "إيداع مستثمر بالخزينة")} ${isEn ? "(does not affect the profit balance)" : "(لا يؤثر على رصيد الأرباح)"}`,
        debit: 0,
        credit: 0,
        treasuryId: tx.treasuryId ?? tx.treasury?.id ?? null,
        treasuryName: tx.treasury?.name ?? null,
        editable: false,
        deletable: false,
        sortOrder: 2,
      });
    }
  }

  rawEntries.sort((a, b) => {
    const tA = new Date(a.date).getTime();
    const tB = new Date(b.date).getTime();
    if (tA !== tB) return tA - tB;
    return a.sortOrder - b.sortOrder;
  });

  let running = 0;
  let totalProfits = 0;
  let totalPaid = 0;
  let profitsCount = 0;
  let paymentsCount = 0;
  let lastPaymentDate: string | null = null;
  let lastPaymentAmount: number | null = null;

  const entries: InvestorStatementEntry[] = rawEntries.map(({ sortOrder: _sort, ...entry }) => {
    void _sort;
    if (entry.kind === "PROFIT") {
      totalProfits = round2(totalProfits + entry.credit);
      profitsCount++;
      running = round2(running + entry.credit);
    } else if (entry.kind === "PAYMENT") {
      totalPaid = round2(totalPaid + entry.debit);
      paymentsCount++;
      running = round2(running - entry.debit);
      lastPaymentDate = entry.date.split("T")[0] || entry.date;
      lastPaymentAmount = entry.debit;
    }
    return {
      ...entry,
      runningBalance: running,
    };
  });

  // The month is read off the same ledger: everything accrued or paid before the
  // current month is what carries over, and the current month adds its own
  // agreed amount and its own payments.
  let carriedOver = 0;
  let paidThisMonth = 0;
  let monthEntitlement = 0;
  for (const entry of entries) {
    const entryDate = new Date(entry.date);
    const inMonth =
      getEgyptYear(entryDate) === asOfYear && getEgyptMonth(entryDate) === asOfMonth;
    if (entry.kind === "PROFIT") {
      if (inMonth) monthEntitlement = round2(monthEntitlement + entry.credit);
      else carriedOver = round2(carriedOver + entry.credit);
    } else if (entry.kind === "PAYMENT") {
      if (inMonth) paidThisMonth = round2(paidThisMonth + entry.debit);
      else carriedOver = round2(carriedOver - entry.debit);
    }
  }
  if (monthEntitlement <= 0) monthEntitlement = monthlyProfit;
  const totalDue = round2(carriedOver + monthEntitlement);

  return {
    investorId: investor.id,
    investorName: investor.name,
    companyName: investor.companyName ?? null,
    investedAmount: round2(Number(investor.investedAmount) || 0),
    monthlyProfit,
    month: {
      year: asOfYear,
      month: asOfMonth,
      entitlement: monthEntitlement,
      carriedOver,
      totalDue,
      paid: paidThisMonth,
      remaining: round2(totalDue - paidThisMonth),
    },
    entries,
    profitsCount,
    paymentsCount,
    totalProfits,
    totalPaid,
    totalCapitalDeposited,
    balance: round2(totalProfits - totalPaid),
    lastPaymentDate,
    lastPaymentAmount,
  };
}

/**
 * The investor statement, on the shared print layout.
 *
 * Capital and monthly profit are the facts the investor checks first, so they
 * sit in the header beside the balances. Every figure is the one
 * the statement computed; labels follow the reader's language, data never does.
 */
export function buildInvestorStatementPrintHtml(
  statement: InvestorStatement,
  company: PrintCompany | null,
  generatedAt: string,
  locale: string,
): string {
  const lang: PrintLang = locale === "en" ? "en" : "ar";
  const labels = printLabels(lang);
  const label = (key: string) => printText(lang, key);

  const docTypeLabel = (entry: InvestorStatementEntry): string => {
    switch (entry.kind) {
      case "PROFIT": return label("print.docProfit");
      case "PAYMENT": return label("print.docInvestorPayment");
      default: return label("print.docCapitalIn");
    }
  };

  const columns: PrintColumn[] = [
    { label: label("print.colIndex"), align: "center", width: "8mm", nowrap: true },
    { label: label("print.colDate"), align: "start", width: "19mm", nowrap: true },
    { label: label("print.colDocNumber"), align: "start", width: "29mm", nowrap: true },
    { label: label("print.colDocType"), align: "start", width: "26mm" },
    { label: label("print.colDetails"), align: "start" },
    { label: `${label("print.colDebit")} (${labels.egp})`, align: "end", width: "20mm" },
    { label: `${label("print.colCredit")} (${labels.egp})`, align: "end", width: "20mm" },
    { label: `${label("print.colRunning")} (${labels.egp})`, align: "end", width: "25mm" },
  ];

  const rows: PrintCell[][] = statement.entries.map((entry, index) => [
    { text: printInteger(index + 1, lang), align: "center", muted: true },
    { text: printDate(entry.date, lang), align: "start" },
    { text: entry.docNumber || "—", align: "start" },
    { text: docTypeLabel(entry), align: "start" },
    { text: entry.treasuryName ? `${entry.label} (${entry.treasuryName})` : entry.label, align: "start" },
    { text: entry.debit > 0 ? printNumber(entry.debit, lang) : "—", align: "end" },
    { text: entry.credit > 0 ? printNumber(entry.credit, lang) : "—", align: "end" },
    { text: printNumber(entry.runningBalance, lang), align: "end", strong: true },
  ]);

  const totals: PrintCell[] = [
    { text: labels.total, align: "start", strong: true, span: 5 },
    { text: printNumber(statement.totalPaid, lang), align: "end", strong: true },
    { text: printNumber(statement.totalProfits, lang), align: "end", strong: true },
    { text: printNumber(statement.balance, lang), align: "end", strong: true },
  ];

  const meta: PrintMetaField[] = [
    { label: label("print.issuedOn"), value: printDate(generatedAt, lang) },
    { label: label("print.capitalLabel"), value: printMoney(statement.investedAmount, lang) },
    { label: label("print.monthlyProfitLabel"), value: printMoney(statement.monthlyProfit, lang) },
  ];
  if (statement.month.entitlement > 0) {
    meta.push({
      label: label("print.monthEntitlementLabel"),
      value: printMoney(statement.month.entitlement, lang),
    });
    meta.push({
      label: label("print.monthCarriedLabel"),
      value: printMoney(statement.month.carriedOver, lang),
    });
    meta.push({
      label: label("print.monthTotalDueLabel"),
      value: printMoney(statement.month.totalDue, lang),
    });
    meta.push({
      label: label("print.monthRemainingLabel"),
      value: printMoney(statement.month.remaining, lang),
    });
  }
  meta.push({ label: label("print.sumCount"), value: printInteger(rows.length, lang) });

  const summary: PrintSummaryField[] = [
    { label: label("print.sumProfits"), value: printMoney(statement.totalProfits, lang) },
    { label: label("print.sumPaidOut"), value: printMoney(statement.totalPaid, lang) },
    { label: label("print.sumBalance"), value: printMoney(statement.balance, lang), emphasis: true },
    {
      label: label("print.sumLastPayment"),
      value: statement.lastPaymentAmount
        ? `${printMoney(statement.lastPaymentAmount, lang)}${statement.lastPaymentDate ? `\u00A0·\u00A0${printDate(statement.lastPaymentDate, lang)}` : ""}`
        : "—",
    },
  ];

  return renderPrintDocument({
    lang,
    company: company ?? null,
    title: label("print.investorStatementTitle"),
    subtitle: statement.investorName,
    meta,
    summary,
    columns,
    rows,
    totals,
    emptyText: label("print.noMovements"),
    signatures: [labels.preparedBy, labels.reviewedBy, labels.approvedBy],
    footerNote: label("print.investorFooter"),
  });
}
