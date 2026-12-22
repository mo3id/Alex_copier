import { describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => [] as { id: string; reason: string; options?: { skipOwnEntry?: boolean } }[]);

vi.mock("@/lib/treasury", () => ({
  postTreasuryTransaction: vi.fn(),
  requireCompanyTreasury: vi.fn(async () => ({ id: "treasury-1" })),
  reverseTreasuryTransaction: vi.fn(
    async (_tx: unknown, id: string, _actor: string, reason: string, options?: { skipOwnEntry?: boolean }) => {
      calls.push({ id, reason, options });
      return { id: `reversal-${id}` };
    },
  ),
  TreasuryError: class TreasuryError extends Error {
    code: string;
    constructor(message: string, code = "TREASURY_ERROR") {
      super(message);
      this.code = code;
    }
  },
}));

import { reverseSaleTreasuryReceipts } from "@/lib/sales-treasury";

const tx = { treasuryTransaction: { findMany: async () => [{ id: "tx-1" }, { id: "tx-2" }] } };

describe("QA 22/12 defect 1: an invoice edit or delete reverses its receipts once", () => {
  it("reverses each linked receipt without posting a second entry", async () => {
    calls.length = 0;
    await reverseSaleTreasuryReceipts(tx as never, {
      companyId: "c1",
      customerId: "cust-1",
      orderId: "order-1",
      invoiceNumber: "SO-2026-000032",
      actorId: "user-1",
      reason: "حذف فاتورة مبيعات SO-2026-000032",
    });
    expect(calls.map((c) => c.id)).toEqual(["tx-1", "tx-2"]);
    for (const call of calls) expect(call.options).toEqual({ skipOwnEntry: true });
  });
});
