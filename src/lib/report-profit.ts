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
 *
 * Which cost to use is decided by whether the company keeps inventory in its
 * books, never by the size of the COGS balance. Reading "balance > 0" as "the
 * ledger has cost" made the cost vanish in the two months that matter most: a
 * month of purchases with no sales (5001 = 0) reported the whole revenue as
 * profit, and a month whose 5001 ran negative reported zero cost beside a
 * million of revenue. A company that posts inventory always has its cost in
 * 5001, so its cost is whatever 5001 says — zero, positive or negative.
 */
export function computeGrossProfit(input: {
  salesRevenueNet: number;
  cogsFromLedger: number;
  totalPurchases: number;
  purchaseShippingCost: number;
  salesReturns: number;
  /** True when the company has a cost-of-goods account at all. */
  ledgerCogsAvailable?: boolean;
}): { costOfGoodsSold: number; shippingSeparate: number; grossProfit: number; cogsSource: "ledger" | "purchases" } {
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const usingLedgerCogs = input.ledgerCogsAvailable ?? input.cogsFromLedger !== 0;
  const costOfGoodsSold = round2(usingLedgerCogs ? input.cogsFromLedger : input.totalPurchases);
  const shippingSeparate = usingLedgerCogs ? 0 : input.purchaseShippingCost;
  const grossProfit = round2(input.salesRevenueNet - costOfGoodsSold - shippingSeparate - input.salesReturns);
  return {
    costOfGoodsSold,
    shippingSeparate,
    grossProfit,
    cogsSource: usingLedgerCogs ? "ledger" : "purchases",
  };
}
