import { describe, it, expect } from "vitest";
import { computeGrossProfit } from "@/lib/report-profit";

// 10.2: transport is capitalised into inventory by the purchase journal, so the
// income statement was subtracting it twice (once inside COGS, once as its own
// line). On the Dec 2026 test data that reported -150 instead of -100.

describe("computeGrossProfit", () => {
  it("does not subtract shipping again when COGS comes from the ledger", () => {
    const r = computeGrossProfit({
      salesRevenueNet: 1200,
      cogsFromLedger: 600,
      totalPurchases: 3950,
      purchaseShippingCost: 50,
      salesReturns: 300,
    });
    expect(r.costOfGoodsSold).toBe(600);
    expect(r.shippingSeparate).toBe(0);
    expect(r.grossProfit).toBe(300);
  });

  it("keeps shipping separate when there is no ledger COGS", () => {
    const r = computeGrossProfit({
      salesRevenueNet: 1000,
      cogsFromLedger: 0,
      totalPurchases: 400,
      purchaseShippingCost: 50,
      salesReturns: 0,
    });
    expect(r.costOfGoodsSold).toBe(400);
    expect(r.shippingSeparate).toBe(50);
    expect(r.grossProfit).toBe(550);
  });

  it("keeps the ledger cost when 5001 is zero and the company keeps inventory", () => {
    // A month of purchases with no sales: 5001 is zero, and the old "> 0" test
    // fell back to the purchases total and reported a 1,000 loss for goods that
    // are still on the shelf.
    const r = computeGrossProfit({
      salesRevenueNet: 0,
      cogsFromLedger: 0,
      totalPurchases: 1000,
      purchaseShippingCost: 0,
      salesReturns: 0,
      ledgerCogsAvailable: true,
    });
    expect(r.costOfGoodsSold).toBe(0);
    expect(r.grossProfit).toBe(0);
    expect(r.cogsSource).toBe("ledger");
  });

  it("keeps a negative ledger cost instead of replacing it with purchases", () => {
    // A reversed sale leaves 5001 negative. The report used to hide the cost
    // entirely and show revenue as profit.
    const r = computeGrossProfit({
      salesRevenueNet: 1000,
      cogsFromLedger: -100,
      totalPurchases: 0,
      purchaseShippingCost: 0,
      salesReturns: 0,
      ledgerCogsAvailable: true,
    });
    expect(r.costOfGoodsSold).toBe(-100);
    expect(r.grossProfit).toBe(1100);
    expect(r.cogsSource).toBe("ledger");
  });

  it("rounds to two decimals", () => {
    const r = computeGrossProfit({
      salesRevenueNet: 100.005,
      cogsFromLedger: 0,
      totalPurchases: 0,
      purchaseShippingCost: 0,
      salesReturns: 0,
    });
    expect(r.grossProfit).toBe(100.01);
  });
});
