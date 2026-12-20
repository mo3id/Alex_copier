import { describe, expect, it } from "vitest";
import { saleJournalSplit } from "@/lib/sales-journal-split";

describe("QA defect 19: a trade-in invoice books only the cash that arrived", () => {
  it("splits a cash invoice with a trade-in between cash, goods and receivable", () => {
    const split = saleJournalSplit({ total: 300, tradeInValue: 100, paymentMethod: "CASH" });
    expect(split).toEqual({ cashPortion: 200, receivablePortion: 0, tradeInValue: 100 });
  });

  it("keeps a credit invoice's remaining balance on the customer", () => {
    const split = saleJournalSplit({ total: 300, tradeInValue: 100, paymentMethod: "CREDIT" });
    expect(split).toEqual({ cashPortion: 0, receivablePortion: 200, tradeInValue: 100 });
  });

  it("leaves a plain invoice exactly as it was", () => {
    expect(saleJournalSplit({ total: 150, tradeInValue: 0, paymentMethod: "CASH" })).toEqual({
      cashPortion: 150,
      receivablePortion: 0,
      tradeInValue: 0,
    });
    expect(saleJournalSplit({ total: 600, paymentMethod: "CREDIT", cashUpfront: 200 })).toEqual({
      cashPortion: 200,
      receivablePortion: 400,
      tradeInValue: 0,
    });
  });
});
