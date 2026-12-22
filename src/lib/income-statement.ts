import { prisma } from "@/lib/prisma";
import { computeGrossProfit } from "@/lib/report-profit";

/**
 * One income statement, for every screen that shows a profit.
 *
 * The company report, the monthly report built on it and the companies screen
 * each used to answer "what did the company earn" with its own arithmetic:
 * revenue with VAT on the companies screen and without it on the report, the
 * purchase total as cost on one and the cost of goods sold from the books on
 * the other. The same December came out 1,007,626 on one screen and 1,006,400 on
 * the other, 1,226 apart, and a manager comparing the two cannot tell which
 * number to believe.
 *
 * The definition below is the one the accountant can defend:
 *   revenue   what the company earned, net of the VAT it collected for others
 *   cost      the cost of the goods actually sold (account 5001 in the books),
 *             never the purchases total — buying stock is not an expense
 *   returns   sales returns reduce revenue, purchase returns are profit-neutral
 *   expenses  operating expenses of the period
 *   payroll   the employer's cost of the staff, for every run that is not a draft
 *   profit    gross profit − expenses + settlements collected − payroll
 */
export interface CompanyIncomeStatement {
  grossSales: number;
  salesTax: number;
  salesRevenueNet: number;
  salesReturns: number;
  purchaseReturns: number;
  costOfGoodsSold: number;
  /** Where the cost came from: the books (5001) or, for a company with no
   *  inventory accounting yet, the purchases total. */
  cogsSource: "ledger" | "purchases";
  purchasesCost: number;
  purchaseShippingCost: number;
  grossProfit: number;
  expenses: number;
  settlementsForProfit: number;
  payrollCost: number;
  netProfit: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export async function loadCompanyIncomeStatement(input: {
  companyId: string;
  from?: Date | null;
  to?: Date | null;
}): Promise<CompanyIncomeStatement> {
  const { companyId, from = null, to = null } = input;
  const range = from || to ? { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } : null;

  const [salesByRate, purchases, expenses, returnsByType, settlements, payrollRuns, cogsAccounts] =
    await Promise.all([
      // Grouped by rate so the tax inside each invoice can be taken out of the
      // revenue: the order total carries the VAT the customer paid, and VAT is
      // collected for the tax authority, not earned.
      prisma.salesOrder.groupBy({
        by: ["taxRate"],
        where: { companyId, ...(range ? { orderDate: range } : {}) },
        _sum: { total: true },
      }),
      prisma.purchaseOrder.aggregate({
        where: {
          companyId,
          status: { notIn: ["DRAFT", "CANCELLED"] },
          ...(range ? { orderDate: range } : {}),
        },
        _sum: { total: true, shippingCost: true },
      }),
      prisma.expense.aggregate({
        where: { companyId, ...(range ? { date: range } : {}) },
        _sum: { amount: true },
      }),
      prisma.returnTransaction.groupBy({
        by: ["type"],
        where: { companyId, ...(range ? { createdAt: range } : {}) },
        _sum: { total: true },
      }),
      prisma.settlement.findMany({
        where: { companyId, status: "VERIFIED", ...(range ? { createdAt: range } : {}) },
        select: { amount: true, direction: true, reason: true },
      }),
      prisma.payrollRun.findMany({
        where: {
          companyId,
          status: { not: "DRAFT" },
          ...(range ? { Period: { companyId, endDate: range } } : {}),
        },
        select: { totalGross: true, totalCompanyInsurance: true },
      }),
      prisma.account.findMany({
        where: {
          companyId,
          OR: [{ code: "5001" }, { name: { contains: "تكلفة البضاعة", mode: "insensitive" } }],
        },
        select: { id: true },
      }),
    ]);

  const grossSales = round2(salesByRate.reduce((sum, row) => sum + (row._sum.total ?? 0), 0));
  const salesTax = round2(
    salesByRate.reduce((sum, row) => {
      const total = row._sum.total ?? 0;
      const rate = Math.max(0, Number(row.taxRate) || 0);
      if (total <= 0 || rate <= 0) return sum;
      return sum + (total - total / (1 + rate / 100));
    }, 0),
  );
  const salesRevenueNet = round2(grossSales - salesTax);

  const salesReturns = round2(returnsByType.find((r) => r.type === "SALE_RETURN")?._sum.total ?? 0);
  const purchaseReturns = round2(returnsByType.find((r) => r.type === "PURCHASE_RETURN")?._sum.total ?? 0);

  const purchasesCost = round2((purchases._sum.total ?? 0) + (purchases._sum.shippingCost ?? 0));
  const purchaseShippingCost = round2(purchases._sum.shippingCost ?? 0);

  // The cost of what was actually sold, from the books. A company with no
  // cost-of-goods account has no inventory accounting yet and falls back to its
  // purchases; one that has the account uses whatever it says, including zero
  // and a negative balance, because that is the truth of its books.
  let cogsFromLedger = 0;
  if (cogsAccounts.length > 0) {
    const cogsLedger = await prisma.journalEntryItem.aggregate({
      where: {
        accountId: { in: cogsAccounts.map((account) => account.id) },
        journalEntry: { companyId, ...(range ? { date: range } : {}) },
      },
      _sum: { debit: true, credit: true },
    });
    cogsFromLedger = round2((cogsLedger._sum.debit ?? 0) - (cogsLedger._sum.credit ?? 0));
  }

  const profitSplit = computeGrossProfit({
    salesRevenueNet,
    cogsFromLedger,
    totalPurchases: purchasesCost,
    purchaseShippingCost,
    salesReturns,
    ledgerCogsAvailable: cogsAccounts.length > 0,
  });

  // Purchase-return refunds are recorded as settlements so the cash comes back,
  // but refunding goods you bought is profit-neutral: the money cancels the
  // purchase cost and is not extra income.
  const settlementsForProfit = round2(
    settlements
      .filter((settlement) => !settlement.reason?.includes("مرتجع مشتريات"))
      .reduce(
        (sum, settlement) =>
          sum + (settlement.direction === "SUBTRACTION" ? -(settlement.amount || 0) : settlement.amount || 0),
        0,
      ),
  );

  const payrollCost = round2(
    payrollRuns.reduce(
      (sum, run) => sum + (run.totalGross || 0) + (run.totalCompanyInsurance || 0),
      0,
    ),
  );

  const totalExpenses = round2(expenses._sum.amount ?? 0);
  const netProfit = round2(
    profitSplit.grossProfit - totalExpenses + settlementsForProfit - payrollCost,
  );

  return {
    grossSales,
    salesTax,
    salesRevenueNet,
    salesReturns,
    purchaseReturns,
    costOfGoodsSold: profitSplit.costOfGoodsSold,
    cogsSource: profitSplit.cogsSource,
    purchasesCost,
    purchaseShippingCost: profitSplit.shippingSeparate,
    grossProfit: profitSplit.grossProfit,
    expenses: totalExpenses,
    settlementsForProfit,
    payrollCost,
    netProfit,
  };
}
