import { prisma } from "./prisma";

/**
 * Per-company balances for a batch of customers, built from the movements that
 * actually name a company.
 *
 * Why not CustomerLedger.balance: that column is a cache the write paths update
 * one by one, and it drifted for 50 of 2,508 customers (some rows read 94,500
 * while the customer owed nothing, others sat at 0 while the customer owed
 * thousands). The movements — invoices, payments, returns, settlements and
 * treasury vouchers — are the record every screen already reconciles against,
 * and the statement builds its parts from them, so the balances page has to use
 * the same source or the two screens will keep disagreeing.
 *
 * The same rules as buildCustomerStatement:
 *  - a cash invoice is billed and settled in the same instant, so it nets to 0;
 *  - a cancelled invoice moves nothing;
 *  - a trade-in value reduces what the invoice added;
 *  - approved sale returns and VERIFIED settlements reduce the debt;
 *  - a treasury cash payout to the customer adds to it, and a reversed voucher
 *    is ignored together with its counter entry.
 *
 * Anything the movements do not explain is returned as `unallocated`: the part
 * of the customer's remaining debt that belongs to no company. Callers must show
 * it, or money disappears from the screen.
 */
export interface CompanyBalance {
  companyId: string | null;
  balance: number;
}

export interface CustomerCompanyBalances {
  byCompany: CompanyBalance[];
  unallocated: number;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export async function buildCustomerCompanyBalances(
  customers: Array<{
    id: string;
    remainingDebt?: number | null;
    /** The company on the customer's own row. */
    companyId?: string | null;
    /** The companies his ledger rows belong to. */
    ledgerCompanyIds?: string[] | null;
  }>,
): Promise<Map<string, CustomerCompanyBalances>> {
  const result = new Map<string, CustomerCompanyBalances>();
  const ids = customers.map((customer) => customer.id);
  if (ids.length === 0) return result;

  const treasuryTxFinder = prisma.treasuryTransaction?.findMany;
  const [sales, payments, returns, settlements, treasuryTxs] = await Promise.all([
    prisma.salesOrder.findMany({
      where: { customerId: { in: ids } },
      select: { customerId: true, companyId: true, total: true, paymentMethod: true, tradeInTotal: true, status: true },
    }),
    prisma.customerPayment.findMany({
      where: { customerId: { in: ids } },
      select: { customerId: true, companyId: true, amount: true },
    }),
    prisma.returnTransaction.findMany({
      where: { customerId: { in: ids }, type: "SALE_RETURN", status: { in: ["APPROVED", "COMPLETED"] } },
      select: { customerId: true, companyId: true, total: true },
    }),
    prisma.settlement.findMany({
      where: { customerId: { in: ids } },
      select: { customerId: true, companyId: true, amount: true, direction: true, status: true },
    }),
    typeof treasuryTxFinder === "function"
      ? treasuryTxFinder({
          where: {
            customerId: { in: ids },
            partyType: "CUSTOMER",
            status: "POSTED",
            settlementId: null,
            voucherType: "PAYMENT",
          },
          select: { id: true, customerId: true, companyId: true, amount: true, reversedTransactionId: true },
        })
      : Promise.resolve([]),
  ]);

  const nets = new Map<string, Map<string, number>>();
  const add = (customerId: string | null, companyId: string | null, amount: number) => {
    if (!customerId || amount === 0) return;
    const key = companyId ?? "__unassigned__";
    const perCustomer = nets.get(customerId) ?? new Map<string, number>();
    perCustomer.set(key, (perCustomer.get(key) ?? 0) + amount);
    nets.set(customerId, perCustomer);
  };

  for (const sale of sales) {
    if (sale.status === "CANCELLED") continue;
    const cash = sale.paymentMethod === "CASH";
    const tradeIn = Number(sale.tradeInTotal) || 0;
    // A cash invoice is billed and covered in the same instant; only the credit
    // part, less any trade-in, moves the balance.
    add(sale.customerId, sale.companyId ?? null, cash ? 0 : sale.total - tradeIn);
  }
  for (const payment of payments) add(payment.customerId, payment.companyId ?? null, -payment.amount);
  for (const ret of returns) add(ret.customerId, ret.companyId ?? null, -ret.total);
  for (const settlement of settlements) {
    if (settlement.status !== "VERIFIED") continue;
    add(settlement.customerId, settlement.companyId ?? null, settlement.direction === "SUBTRACTION" ? settlement.amount : -settlement.amount);
  }
  const reversedIds = new Set(
    treasuryTxs.map((tx) => tx.reversedTransactionId).filter((id): id is string => Boolean(id)),
  );
  for (const tx of treasuryTxs) {
    if (tx.reversedTransactionId || reversedIds.has(tx.id)) continue;
    add(tx.customerId, tx.companyId ?? null, tx.amount);
  }

  for (const customer of customers) {
    const perCustomer = nets.get(customer.id) ?? new Map<string, number>();
    const byCompany: CompanyBalance[] = [...perCustomer.entries()].map(([key, balance]) => ({
      companyId: key === "__unassigned__" ? null : key,
      balance: round2(balance),
    }));
    const movementTotal = byCompany.reduce((sum, row) => sum + row.balance, 0);
    let unallocated = round2((customer.remainingDebt ?? 0) - movementTotal);
    // A balance the movements do not explain is not «بلا شركة»: a customer
    // whose opening balance was posted on his ledger belongs to the company
    // that ledger names, and the customers list and the trial balance already
    // put him there. Filing him under «رصيد غير موزّع» said the opposite.
    if (Math.abs(unallocated) > 0.005) {
      const home = customer.companyId
        ?? (customer.ledgerCompanyIds && customer.ledgerCompanyIds.length === 1 ? customer.ledgerCompanyIds[0] : null);
      if (home) {
        const existing = byCompany.find((row) => row.companyId === home);
        if (existing) existing.balance = round2(existing.balance + unallocated);
        else byCompany.push({ companyId: home, balance: unallocated });
        unallocated = 0;
      }
    }
    result.set(customer.id, { byCompany, unallocated });
  }
  return result;
}

/** The balance of one company for a customer, read off the batch above. */
export function companyBalanceOf(
  balances: CustomerCompanyBalances | undefined,
  companyId: string,
): number {
  if (!balances) return 0;
  return balances.byCompany.find((row) => row.companyId === companyId)?.balance ?? 0;
}
