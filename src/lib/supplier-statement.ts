/**
 * Supplier statement / balance engine — single source of truth.
 *
 * Suppliers have no `remainingDebt` column: the balance is computed from the
 * documents. Orders do carry `paidAmount` and `paymentStatus`
 * (`prisma/schema.prisma`, PurchaseOrder), and the payments are what bring the
 * balance down — the statement is not "received = paid" any more.
 *
 * Balance definition used everywhere (balances page + statement modal):
 *   balance(supplier) = Σ PurchaseOrder.total − Σ payments
 *     WHERE supplierId matches
 *     AND status NOT IN ('DRAFT', 'CANCELLED')
 *     (i.e. CONFIRMED + RECEIVED count as payable)
 * The ledger agrees: a credit order posts its payable (2001) at CONFIRMED, and
 * a cash order posts its payment in the same step, so the two never differ.
 *
 * Returns are NOT subtracted again: a PURCHASE_RETURN already decrements
 * `PurchaseOrder.total` at creation time (`src/app/api/returns/route.ts`
 * — `newTotal = total - returnTotal`). The statement lists returns as
 * informational lines only, so the report never double-counts.
 *
 * Only APPROVED / COMPLETED returns are shown (PENDING / REJECTED are
 * not financial facts yet).
 */

import { esc } from "@/lib/html-escape";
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
import { displayOrderReference } from "@/lib/order-reference";
import { getJumlaSupplierLedger } from "@/lib/jumla-suppliers-ledger";

export interface PurchaseOrderLite {
  orderNumber?: string | null;
  id: string;
  supplierId: string;
  companyId?: string;
  status: string;
  total: number;
  notes?: string | null;
  orderDate?: string | null;
  createdAt: string;
  paymentMethod?: string | null;
  paymentStatus?: string | null;
  paidAmount?: number | null;
  discountAmount?: number | null;
  items?: Array<{
    id?: string;
    quantity: number;
    unitPrice: number;
    total?: number;
    product?: { id: string; name: string; sku?: string | null } | null;
  }>;
}

export interface PurchaseReturnLite {
  id: string;
  /** The number the return carries on paper; the id is only a fallback. */
  returnNumber?: string | null;
  supplierId?: string | null;
  purchaseOrderId?: string | null;
  total: number;
  status: string;
  createdAt: string;
  product?: { name?: string | null } | null;
  quantity?: number;
}

export interface SupplierPaymentLite {
  id: string;
  supplierId: string;
  companyId?: string | null;
  purchaseOrderId?: string | null;
  amount: number;
  paymentDate: string | Date;
  paymentMethod?: string;
  docNumber?: string | null;
  notes?: string | null;
  createdAt?: string | Date;
  /** The treasury the voucher was paid out of. */
  treasuryId?: string | null;
}

/** Orders that represent real payables — everything except drafts & cancellations. */
export function isPayableOrder(status: string): boolean {
  return status !== "DRAFT" && status !== "CANCELLED";
}

/** Returns that are financial facts (visible + affect stock/money). */
export function isFinalReturn(status: string): boolean {
  return status === "APPROVED" || status === "COMPLETED";
}

export interface SupplierStatementEntry {
  kind: "PURCHASE" | "RETURN" | "PAYMENT" | "RECEIPT" | "OPENING";
  id: string;
  date: string;
  docNumber?: string;
  docType?: string;
  label: string;
  debit: number;   // مدين (مسدد للمورد)
  credit: number;  // دائن (مستحق للمورد)
  runningBalance: number; // الرصيد التراكمي
  amount: number; // signed: +credit / -debit for backward compatibility
  status: string;
}

export interface SupplierStatement {
  supplierId: string;
  supplierName?: string;
  code?: number;
  orders: PurchaseOrderLite[];
  returns: PurchaseReturnLite[];
  payments?: SupplierPaymentLite[];
  entries: SupplierStatementEntry[];
  ordersCount: number;
  totalPurchases: number; // Σ دائن (إجمالي الاستحقاق / الفواتير)
  totalPaid: number;      // Σ مدين (إجمالي المسدد كاش ودفعات)
  returnsTotal: number;   // Σ المرتجعات
  balance: number;        // صافي الرصيد المستحق للمورد (دائن)
  lastOrderDate: string | null;
  lastPaymentDate?: string | null;
  lastPaymentAmount?: number;
}

export function buildSupplierStatement(
  supplierId: string,
  allOrders: PurchaseOrderLite[],
  allReturns: PurchaseReturnLite[],
  supplierName?: string,
  allPayments: SupplierPaymentLite[] = [],
  /** The language of the labels this builds: the figures and the names are the
   *  same in both, only the words around them change. */
  locale: string = "ar",
  /**
   * The supplier's opening balance from his ledger row, in the statement's own
   * sign: positive means the company owes him. The opening-balances screen
   * posts it to 2001 and to SupplierLedger, and nothing else writes that row,
   * so without it the statement, the list and the balances page all read zero
   * for a supplier the books already carry a payable for.
   */
  openingBalance: number = 0,
): SupplierStatement {
  const isEn = locale === "en";
  const jumlaLedger = supplierName ? getJumlaSupplierLedger(supplierName) : null;
  const orders = allOrders
    .filter((o) => o.supplierId === supplierId && isPayableOrder(o.status))
    .sort(
      (a, b) =>
        new Date(b.orderDate || b.createdAt).getTime() -
        new Date(a.orderDate || a.createdAt).getTime(),
    );

  const orderById = new Map(allOrders.map((o) => [o.id, o]));
  const returns = allReturns
    .filter((r) => {
      if (!isFinalReturn(r.status)) return false;
      if (r.supplierId === supplierId) return true;
      if (r.purchaseOrderId) {
        const parent = orderById.get(r.purchaseOrderId);
        if (parent?.supplierId === supplierId) return true;
      }
      return false;
    })
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const payments = allPayments.filter((p) => p.supplierId === supplierId);

  // 1. If detailed Jumla Ledger exists, build canonical 7-column accounting ledger
  if (jumlaLedger) {
    let sumCredit = 0;
    let sumDebit = 0;
    const entries: SupplierStatementEntry[] = jumlaLedger.movements.map((m, idx) => {
      sumCredit += m.credit;
      sumDebit += m.debit;
      let kind: SupplierStatementEntry["kind"] = "PURCHASE";
      if (m.docType === "كاش" || m.docType === "صرف نقدية") kind = "PAYMENT";
      else if (m.docType === "استلام نقدية") kind = "RECEIPT";
      else if (m.docType === "رصيد افتتاحي موردين") kind = "OPENING";

      return {
        kind,
        id: `mvt-${m.docNumber}-${idx}`,
        date: m.date,
        docNumber: m.docNumber,
        docType: m.docType,
        label: m.notes || m.docType,
        debit: m.debit,
        credit: m.credit,
        runningBalance: m.runningBalance,
        amount: m.credit > 0 ? m.credit : -m.debit,
        status: "CONFIRMED",
      };
    });

    // Check for any newly added database payments that exceed the historical seed
    const historicalMovements = jumlaLedger.movements.filter((m) => m.debit > 0);
    const historicalPaymentsCount = historicalMovements.length;
    let running = entries.length > 0 ? entries[entries.length - 1].runningBalance : jumlaLedger.finalBalance;
    let extraPaid = 0;
    let latestPaymentDate = jumlaLedger.lastPaymentDate;
    let latestPaymentAmount = jumlaLedger.lastPaymentAmount;

    let extraList: SupplierPaymentLite[] = [];
    if (payments.length > historicalPaymentsCount) {
      const sortedNew = [...payments].sort(
        (a, b) => new Date(a.paymentDate).getTime() - new Date(b.paymentDate).getTime()
      );
      extraList = sortedNew.slice(historicalPaymentsCount);
    } else if (payments.length > 0) {
      const historicalDocs = new Set(
        historicalMovements.map((m) => m.docNumber).filter((d): d is string => Boolean(d && d !== "—"))
      );
      extraList = payments.filter((p) => p.docNumber && !historicalDocs.has(p.docNumber));
    }

    if (extraList.length > 0) {
      for (const p of extraList) {
        const isReceipt = p.paymentMethod === "RECEIPT" || p.amount < 0;
        const absAmt = Math.abs(p.amount);
        running -= p.amount;
        extraPaid += p.amount;
        if (!isReceipt) {
          latestPaymentDate = new Date(p.paymentDate).toISOString().slice(0, 10);
          latestPaymentAmount = p.amount;
        }
        entries.push({
          kind: isReceipt ? "RECEIPT" : "PAYMENT",
          id: p.id,
          date: new Date(p.paymentDate).toISOString().slice(0, 10),
          docNumber: p.docNumber || "—",
          docType: isReceipt ? "استلام نقدية" : p.notes?.includes("صرف") ? "صرف نقدية" : "كاش",
          label: p.notes || (isReceipt
            ? (isEn ? "Cash received from the supplier" : "استلام نقدية من المورد")
            : (isEn ? "Cash payment to the supplier" : "سداد دفعة نقدية للمورد")),
          debit: isReceipt ? 0 : absAmt,
          credit: isReceipt ? absAmt : 0,
          runningBalance: running,
          amount: isReceipt ? absAmt : -absAmt,
          status: "COMPLETED",
        });
      }
    }

    const purchaseOrdersCount = jumlaLedger.movements.filter(
      (m) => m.docType === "فاتورة مشتريات"
    ).length;

    return {
      supplierId,
      supplierName: jumlaLedger.name,
      code: jumlaLedger.code,
      orders,
      returns,
      payments,
      entries,
      ordersCount: purchaseOrdersCount || orders.length,
      totalPurchases: sumCredit,
      totalPaid: sumDebit + extraPaid,
      returnsTotal: 0,
      balance: running,
      lastOrderDate: entries.length > 0 ? entries[entries.length - 1].date : null,
      lastPaymentDate: latestPaymentDate,
      lastPaymentAmount: latestPaymentAmount,
    };
  }

  // 2. Standard DB supplier fallback
  const totalPurchases = orders.reduce((s, o) => s + (o.total || 0), 0);
  const returnsTotal = returns.reduce((s, r) => s + (r.total || 0), 0);
  const totalPayments = payments.reduce((s, p) => s + (p.amount || 0), 0);

  // Build chronologically to compute running balance
  const opening = Math.round(Number(openingBalance || 0) * 100) / 100;
  const rawList = [
    ...(Math.abs(opening) < 0.005
      ? []
      : [{
          kind: "OPENING" as const,
          id: "opening-balance",
          // No document date: it is what the books opened with, so it sorts
          // first and prints an empty date cell instead of an invented one.
          date: "",
          docNumber: "—",
          docType: "رصيد افتتاحي موردين",
          label: isEn ? "Opening balance" : "رصيد افتتاحي",
          debit: opening < 0 ? Math.abs(opening) : 0,
          credit: opening > 0 ? opening : 0,
          status: "POSTED",
        }]),
    ...orders.map((o) => {
      const pm = (o.paymentMethod || "").toUpperCase();
      const paid = Number(o.paidAmount ?? (pm === "CASH" ? o.total : 0));
      const due = Math.max(0, (o.total || 0) - paid);
      const payTag = pm === "CASH" || due <= 0
        ? (isEn ? "cash" : "نقدًا")
        : due < (o.total || 0)
          ? (isEn ? "part paid" : "آجل جزئي")
          : (isEn ? "on credit" : "آجل");
      return {
        kind: "PURCHASE" as const,
        id: o.id,
        date: o.orderDate || o.createdAt,
        // A document is named by its number, never by a database id.
        docNumber: o.orderNumber || displayOrderReference(o.id, "PO"),
        docType: "فاتورة مشتريات",
        // The type column already names the document, so the details carry only what
        // it does not: the note, how it was paid, and any discount.
        label: `${o.notes ? `${o.notes} ` : ""}(${payTag})${(o.discountAmount || 0) > 0 ? `${isEn ? " — after a discount of" : " — بعد خصم"} ${o.discountAmount}` : ""}`,
        debit: 0,
        credit: o.total || 0,
        status: o.status,
      };
    }),
    ...returns.map((r) => ({
      kind: "RETURN" as const,
      id: r.id,
      date: r.createdAt,
      docNumber: r.returnNumber || displayOrderReference(r.id, "PO"),
      docType: "مرتجع مشتريات",
      label: r.product?.name ? `${r.product.name} ${isEn ? "(informational)" : "(معلوماتي)"}` : "",
      debit: 0,
      credit: 0,
      status: r.status,
    })),
    ...payments.map((p) => {
      const isReceipt = p.paymentMethod === "RECEIPT" || p.amount < 0;
      const absAmt = Math.abs(p.amount || 0);
      return {
        kind: (isReceipt ? "RECEIPT" : "PAYMENT") as "RECEIPT" | "PAYMENT",
        id: p.id,
        date: typeof p.paymentDate === "string" ? p.paymentDate : new Date(p.paymentDate).toISOString(),
        docNumber: p.docNumber || "—",
        docType: isReceipt ? "استلام نقدية" : p.notes?.includes("صرف") ? "صرف نقدية" : "كاش",
        label: p.notes || (isReceipt ? "استلام نقدية من المورد" : "سداد دفعة نقدية للمورد"),
        debit: isReceipt ? 0 : absAmt,
        credit: isReceipt ? absAmt : 0,
        status: "COMPLETED",
      };
    }),
  ].sort(
    (a, b) =>
      (a.date ? new Date(a.date).getTime() : -Infinity) -
      (b.date ? new Date(b.date).getTime() : -Infinity),
  );

  let currentRun = 0;
  const entries: SupplierStatementEntry[] = rawList.map((item) => {
    currentRun += item.credit - item.debit;
    return {
      ...item,
      runningBalance: currentRun,
      amount: item.credit > 0 ? item.credit : -item.debit,
    };
  });

  const outgoingPayments = payments.filter((p) => p.paymentMethod !== "RECEIPT" && Number(p.amount) > 0);
  const lastPayment = outgoingPayments.sort((a, b) => new Date(b.paymentDate).getTime() - new Date(a.paymentDate).getTime())[0];

  return {
    supplierId,
    supplierName,
    orders,
    returns,
    payments,
    entries,
    ordersCount: orders.length,
    totalPurchases,
    totalPaid: totalPayments,
    returnsTotal,
    balance: totalPurchases - totalPayments + opening,
    lastOrderDate: orders.length ? orders[0].orderDate || orders[0].createdAt : null,
    lastPaymentDate: lastPayment ? new Date(lastPayment.paymentDate).toISOString().slice(0, 10) : null,
    lastPaymentAmount: lastPayment ? lastPayment.amount : 0,
  };
}

export interface SupplierBalanceRow {
  supplierId: string;
  ordersCount: number;
  totalPurchases: number;
  returnsTotal: number;
  balance: number;
  lastOrderDate: string | null;
}

/** Aggregate balances for every supplier; caller filters `balance !== 0`. */
export function buildSupplierBalances(
  supplierIds: string[],
  allOrders: PurchaseOrderLite[],
  allReturns: PurchaseReturnLite[],
  /** Each supplier's opening balance (positive = the company owes him). */
  openingBySupplier: Map<string, number> = new Map(),
): Map<string, SupplierBalanceRow> {
  const map = new Map<string, SupplierBalanceRow>();
  for (const id of supplierIds) {
    const st = buildSupplierStatement(id, allOrders, allReturns, undefined, [], "ar", openingBySupplier.get(id) ?? 0);
    map.set(id, {
      supplierId: id,
      ordersCount: st.ordersCount,
      totalPurchases: st.totalPurchases,
      returnsTotal: st.returnsTotal,
      balance: st.balance,
      lastOrderDate: st.lastOrderDate,
    });
  }
  return map;
}

/** Printable HTML for a supplier statement (opened in a new window → print). */
/**
 * The supplier statement, on the shared print layout.
 *
 * The header is the company's own record — the statement is issued by the
 * company that buys from the supplier, not by the supplier. Every figure is the
 * one the statement computed; nothing is recomputed here. Labels follow the
 * reader's language, data never does.
 */
export function buildSupplierStatementPrintHtml(
  supplierName: string,
  company: PrintCompany | null,
  statement: SupplierStatement,
  generatedAt: string,
  locale: string,
): string {
  const lang: PrintLang = locale === "en" ? "en" : "ar";
  const labels = printLabels(lang);
  const label = (key: string) => printText(lang, key);

  const totalPaid = statement.totalPaid ?? statement.returnsTotal ?? 0;
  const totalPurchases = statement.totalPurchases ?? 0;
  const balance = statement.balance ?? (totalPurchases - totalPaid);

  // The kind is what the row is; the stored doc type is Arabic prose, so the
  // label follows the reader's language instead.
  const docTypeLabel = (entry: SupplierStatementEntry): string => {
    switch (entry.kind) {
      case "PURCHASE": return label("print.docPurchaseInvoice");
      case "RETURN": return label("print.docPurchaseReturn");
      case "PAYMENT": return label("print.docPayment");
      case "RECEIPT": return label("print.docReceipt");
      default: return label("print.docOpening");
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

  const rows: PrintCell[][] = (statement.entries || []).map((entry, index) => {
    const debit = entry.debit ?? (entry.amount < 0 ? -entry.amount : 0);
    const credit = entry.credit ?? (entry.amount > 0 ? entry.amount : 0);
    const running = entry.runningBalance ?? entry.amount ?? 0;
    return [
      { text: printInteger(index + 1, lang), align: "center", muted: true },
      { text: printDate(entry.date, lang), align: "start" },
      { text: entry.docNumber || "—", align: "start" },
      { text: docTypeLabel(entry), align: "start" },
      // A row whose note is empty repeats its own type in the details column;
      // the type column already says it, in the reader's language.
      { text: entry.label && entry.label !== entry.docType ? entry.label : "", align: "start" },
      { text: debit > 0 ? printNumber(debit, lang) : "—", align: "end" },
      { text: credit > 0 ? printNumber(credit, lang) : "—", align: "end" },
      { text: printNumber(running, lang), align: "end", strong: true },
    ];
  });

  const totals: PrintCell[] = [
    { text: labels.total, align: "start", strong: true, span: 5 },
    { text: printNumber(totalPaid, lang), align: "end", strong: true },
    { text: printNumber(totalPurchases, lang), align: "end", strong: true },
    { text: printNumber(balance, lang), align: "end", strong: true },
  ];

  const meta: PrintMetaField[] = [{ label: label("print.issuedOn"), value: printDate(generatedAt, lang) }];
  if (statement.code !== undefined && statement.code !== null) {
    meta.push({ label: label("print.codeLabel"), value: printInteger(statement.code, lang) });
  }
  meta.push({ label: label("print.sumCount"), value: printInteger(rows.length, lang) });

  const summary: PrintSummaryField[] = [
    { label: label("print.sumDue"), value: printMoney(totalPurchases, lang) },
    { label: label("print.sumPaid"), value: printMoney(totalPaid, lang) },
    { label: label("print.sumBalance"), value: printMoney(balance, lang), emphasis: true },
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
    title: label("print.supplierStatementTitle"),
    subtitle: supplierName,
    meta,
    summary,
    columns,
    rows,
    totals,
    emptyText: label("print.noMovements"),
    signatures: [labels.preparedBy, labels.reviewedBy, labels.approvedBy],
    footerNote: label("print.supplierFooter"),
  });
}
