import { describe, expect, it } from "vitest";
import { splitLiveMovements } from "@/lib/treasury-live";

/**
 * The cash position counts live money. A receipt its invoice's delete reversed
 * used to be counted twice — 100 in from the receipt and 100 out from the
 * refund — while the box was back at zero.
 */
describe("live treasury movements", () => {
  it("drops both halves of a reversal pair inside the window", () => {
    const sums = splitLiveMovements([
      { id: "rcv", direction: "IN", amount: 100, reversedTransactionId: null },
      { id: "refund", direction: "OUT", amount: 100, reversedTransactionId: "rcv" },
    ]);
    expect(sums).toMatchObject({ in: 0, out: 0, count: 0, grossIn: 100, grossOut: 100, reversedIn: 100, reversedOut: 100 });
  });

  it("keeps the live vouchers of the same day", () => {
    const sums = splitLiveMovements([
      { id: "rcv", direction: "IN", amount: 100, reversedTransactionId: null },
      { id: "refund", direction: "OUT", amount: 100, reversedTransactionId: "rcv" },
      { id: "rcv2", direction: "IN", amount: 250, reversedTransactionId: null },
      { id: "pay2", direction: "OUT", amount: 40, reversedTransactionId: null },
    ]);
    expect(sums.in).toBe(250);
    expect(sums.out).toBe(40);
    expect(sums.count).toBe(2);
    expect(sums.grossIn).toBe(350);
    expect(sums.grossOut).toBe(140);
  });

  it("counts a reversal whose original is in an earlier window", () => {
    // The receipt was last month; the money really left the box today.
    const sums = splitLiveMovements([
      { id: "refund", direction: "OUT", amount: 100, reversedTransactionId: "old-receipt" },
    ]);
    expect(sums.out).toBe(100);
    expect(sums.count).toBe(1);
    expect(sums.reversedOut).toBe(0);
  });

  it("does not count a reversal row as a live voucher", () => {
    const sums = splitLiveMovements([
      { id: "old", direction: "IN", amount: 500, reversedTransactionId: null },
      { id: "rev", direction: "OUT", amount: 500, reversedTransactionId: "old" },
      { id: "new", direction: "IN", amount: 700, reversedTransactionId: null },
    ]);
    expect(sums.in).toBe(700);
    expect(sums.out).toBe(0);
    expect(sums.count).toBe(1);
  });
});

describe("the invoice delete marks the receipt it refunds", () => {
  it("links the refund voucher to the receipt when the whole receipt came back", async () => {
    const { readFileSync } = await import("node:fs");
    const source = readFileSync("src/app/api/sales/[id]/route.ts", "utf8");
    const start = source.indexOf("const refundedReceipt");
    expect(start).toBeGreaterThan(-1);
    const block = source.slice(start, start + 2400);
    // The refund looks for the live receipt of exactly this amount…
    expect(block).toContain("customerPaymentId: { not: null }");
    expect(block).toContain("reversedTransactionId: null");
    expect(block).toContain("amount: { gte: collectedElsewhere - 0.01, lte: collectedElsewhere + 0.01 }");
    // …and the voucher it posts says it is that receipt's reversal.
    expect(block).toContain("...(refundedReceipt ? { reversedTransactionId: refundedReceipt.id } : {})");
  });
});
