/**
 * Money-side maths for the dashboard.
 *
 * The dashboard used to be built from service-request counts, so the manager
 * could read every card and still not know how much cash was in the treasury,
 * who owed him money, or what the stock on the shelf was worth. These helpers
 * hold the parts of that picture that need more than one query: turning a
 * per-customer ledger balance into an ageing table, and turning revenue and
 * cost into a margin that survives a month with no sales.
 *
 * Everything here is pure so it can be unit-tested without a database
 * (tests/lib/dashboard-finance.test.ts).
 */

export type AgeBucketKey = "0-30" | "31-60" | "61-90" | "90+" | "no_invoice";

export const AGE_BUCKETS: AgeBucketKey[] = ["0-30", "31-60", "61-90", "90+", "no_invoice"];

/** The bucket a receivable falls in, by the age of the document that created it. */
export function ageBucketForDays(days: number): AgeBucketKey {
  if (days <= 30) return "0-30";
  if (days <= 60) return "31-60";
  if (days <= 90) return "61-90";
  return "90+";
}

/** Whole days between two instants, never negative. */
export function daysBetween(from: Date | string, to: Date): number {
  const start = typeof from === "string" ? new Date(from) : from;
  const ms = to.getTime() - start.getTime();
  return Math.max(0, Math.floor(ms / 86_400_000));
}

/** Two-decimal rounding, so summed floats do not drift into 0.30000000000004. */
export function round2(value: number): number {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

export interface LedgerBalanceRow {
  customerId: string;
  customerName: string;
  companyId: string | null;
  companyName: string | null;
  /** Positive = the customer owes us. Credit balances are filtered out by the caller. */
  balance: number;
}

export interface OpenInvoiceRow {
  id: string;
  customerId: string;
  orderDate: Date | string;
  /** total − paidAmount − creditUsed, already positive. */
  remaining: number;
}

export interface AgeingBucket {
  key: AgeBucketKey;
  amount: number;
}

export interface DebtorRow {
  customerId: string;
  name: string;
  companyId: string | null;
  companyName: string | null;
  balance: number;
  /** Age in days of the oldest open invoice the balance is applied to; null when the balance has no invoice. */
  oldestDays: number | null;
  oldestInvoiceDate: string | null;
}

export interface ReceivablesSummary {
  /** Sum of positive customer-ledger balances — the figure the books carry. */
  total: number;
  /** The same total split by the age of the invoice each part belongs to. */
  buckets: AgeingBucket[];
  /** Customers holding a positive balance. */
  customers: number;
  top: DebtorRow[];
  /** Sum of open invoices for those customers (what the sales screens say is unpaid). */
  openInvoicesTotal: number;
  /** Open invoices the ledger balance does not cover — a reconciliation gap, not a debt. */
  uncoveredInvoices: number;
}

/**
 * Age a set of customer-ledger balances.
 *
 * The ledger says *how much* a customer owes but not *since when*; the invoices
 * carry the dates. So each customer's balance is applied to their open invoices
 * oldest-first, which is how a customer paying a lump sum actually clears them.
 * Whatever is left after the invoices is an opening balance with no document
 * behind it and gets its own bucket instead of being aged as if it were new.
 */
export function ageReceivables(
  ledger: LedgerBalanceRow[],
  invoices: OpenInvoiceRow[],
  now: Date,
): ReceivablesSummary {
  const invoicesByCustomer = new Map<string, OpenInvoiceRow[]>();
  for (const invoice of invoices) {
    const list = invoicesByCustomer.get(invoice.customerId);
    if (list) list.push(invoice);
    else invoicesByCustomer.set(invoice.customerId, [invoice]);
  }
  for (const list of invoicesByCustomer.values()) {
    list.sort((a, b) => new Date(a.orderDate).getTime() - new Date(b.orderDate).getTime());
  }

  const buckets: Record<AgeBucketKey, number> = {
    "0-30": 0,
    "31-60": 0,
    "61-90": 0,
    "90+": 0,
    no_invoice: 0,
  };
  const debtors: DebtorRow[] = [];
  let total = 0;
  let openInvoicesTotal = 0;
  let uncoveredInvoices = 0;

  for (const row of ledger) {
    const balance = round2(row.balance);
    if (balance <= 0) continue;

    const own = invoicesByCustomer.get(row.customerId) ?? [];
    let remaining = balance;
    let oldestDays: number | null = null;
    let oldestInvoiceDate: string | null = null;
    let invoiceRemaining = 0;

    for (const invoice of own) {
      invoiceRemaining += invoice.remaining;
      if (remaining <= 0) continue;
      const take = Math.min(remaining, invoice.remaining);
      if (take <= 0) continue;
      const age = daysBetween(invoice.orderDate, now);
      buckets[ageBucketForDays(age)] += take;
      remaining = round2(remaining - take);
      if (oldestDays === null) {
        oldestDays = age;
        oldestInvoiceDate = new Date(invoice.orderDate).toISOString();
      }
    }

    if (remaining > 0) buckets.no_invoice += remaining;

    // An invoice the balance does not reach is money the sales screens count
    // and the ledger does not: report it rather than silently dropping it.
    uncoveredInvoices += Math.max(0, round2(invoiceRemaining - (balance - remaining)));

    total += balance;
    openInvoicesTotal += invoiceRemaining;
    debtors.push({
      customerId: row.customerId,
      name: row.customerName,
      companyId: row.companyId,
      companyName: row.companyName,
      balance,
      oldestDays,
      oldestInvoiceDate,
    });
  }

  debtors.sort((a, b) => b.balance - a.balance);

  return {
    total: round2(total),
    buckets: AGE_BUCKETS.map((key) => ({ key, amount: round2(buckets[key]) })),
    customers: debtors.length,
    top: debtors.slice(0, 10),
    openInvoicesTotal: round2(openInvoicesTotal),
    uncoveredInvoices: round2(uncoveredInvoices),
  };
}

export interface MarginSummary {
  revenue: number;
  cost: number;
  margin: number;
  /** null when there was no revenue: a 0% margin would read as "we lost money". */
  marginPct: number | null;
}

export function summariseMargin(revenue: number, cost: number): MarginSummary {
  const netRevenue = round2(revenue);
  const netCost = round2(cost);
  const margin = round2(netRevenue - netCost);
  return {
    revenue: netRevenue,
    cost: netCost,
    margin,
    marginPct: netRevenue > 0 ? round2((margin / netRevenue) * 100) : null,
  };
}

/** Percentage change against the previous period; null when there is nothing to compare with. */
export function changePct(current: number, previous: number): number | null {
  if (!Number.isFinite(previous) || previous === 0) return null;
  return round2(((current - previous) / Math.abs(previous)) * 100);
}

export interface MoneyAlert {
  kind: string;
  severity: "HIGH" | "MEDIUM";
  count: number;
  /** Money at stake, when the alert has a number behind it. */
  amount?: number;
  href: string;
  /**
   * What the alert costs if it is ignored, ranked. A hole in the cash beats a
   * shelf that has not moved: the list is read top-down and stops where the
   * reader stops, so the order has to be the order of consequence.
   */
  risk: number;
}

/**
 * Alerts are read in the order of what they cost, not in the order the code
 * happened to push them: a negative treasury of 99k outranks four negative
 * stock rows. Ties fall back to severity, then to the count.
 */
export function sortAlertsByMoney<T extends MoneyAlert>(alerts: T[]): T[] {
  const severityRank = { HIGH: 0, MEDIUM: 1 } as const;
  return [...alerts].sort((a, b) => {
    // Risk first: a negative box outranks a dead shelf however much money the
    // shelf holds, because the first is cash that is not there.
    const riskDiff = a.risk - b.risk;
    if (riskDiff !== 0) return riskDiff;
    const amountDiff = Math.abs(b.amount ?? 0) - Math.abs(a.amount ?? 0);
    if (amountDiff !== 0) return amountDiff;
    const severityDiff = severityRank[a.severity] - severityRank[b.severity];
    if (severityDiff !== 0) return severityDiff;
    return b.count - a.count;
  });
}

/** Stock value at cost, so an empty shelf is 0 and a negative row subtracts. */
export function stockValueAtCost(rows: { quantity: number; unitCost: number | null }[]): number {
  return round2(
    rows.reduce((sum, row) => sum + Number(row.quantity ?? 0) * Number(row.unitCost ?? 0), 0),
  );
}
