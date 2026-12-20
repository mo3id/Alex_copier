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

describe("QA defect 20: a correction reverses the old entry instead of deleting it", () => {
  it("mirrors every line so the old entry nets to zero", async () => {
    const { reverseJournalLines } = await import("@/lib/sales-journal");
    const reversed = reverseJournalLines([
      { accountId: "cash", debit: 300 },
      { accountId: "revenue", credit: 300 },
      { accountId: "cogs", debit: 200 },
      { accountId: "inventory", credit: 200 },
    ]);
    expect(reversed).toEqual([
      { accountId: "cash", debit: 0, credit: 300 },
      { accountId: "revenue", debit: 300, credit: 0 },
      { accountId: "cogs", debit: 0, credit: 200 },
      { accountId: "inventory", debit: 200, credit: 0 },
    ]);
    const debits = reversed.reduce((s, l) => s + Number(l.debit || 0), 0);
    const credits = reversed.reduce((s, l) => s + Number(l.credit || 0), 0);
    expect(debits).toBe(credits);
  });
});
