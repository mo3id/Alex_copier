/**
 * Gross profit for the company report.
 *
 * Purchase shipping is capitalised into inventory (the purchase journal debits
 * 1200 with goods + transport), so it already sits inside the cost of goods
 * sold the moment a unit is sold. Subtracting it a second time as its own line
 * understated profit by exactly the shipping amount (250 instead of 300, and
 * -150 instead of -100 on the Dec 2026 test data). It is only a separate cost
 * when there is no ledger COGS and we fall back to the purchase totals, which
 * never include transport.
 */
export function computeGrossProfit(input: {
  salesRevenueNet: number;
  cogsFromLedger: number;
  totalPurchases: number;
  purchaseShippingCost: number;
  salesReturns: number;
}): { costOfGoodsSold: number; shippingSeparate: number; grossProfit: number } {
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const usingLedgerCogs = input.cogsFromLedger > 0;
  const costOfGoodsSold = usingLedgerCogs ? input.cogsFromLedger : input.totalPurchases;
  const shippingSeparate = usingLedgerCogs ? 0 : input.purchaseShippingCost;
  const grossProfit = round2(input.salesRevenueNet - costOfGoodsSold - shippingSeparate - input.salesReturns);
  return { costOfGoodsSold, shippingSeparate, grossProfit };
}
