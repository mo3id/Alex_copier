import { describe, expect, it, vi } from "vitest";

const posted: { referenceType: string; referenceId: string; description: string; lines: unknown[] }[] = [];

vi.mock("@/lib/accounting/journal", () => ({
  postJournalEntry: vi.fn(async (_tx: unknown, input: { referenceType: string; referenceId: string; description: string; lines: unknown[] }) => {
    posted.push(input);
    return "je-rev";
  }),
  resolveAccountId: vi.fn(async () => "acc"),
}));

vi.mock("@/lib/treasury", () => ({
  postTreasuryTransaction: vi.fn(),
  requireCompanyTreasury: vi.fn(),
  reverseTreasuryTransaction: vi.fn(),
}));

vi.mock("@/lib/document-number", () => ({ nextDocumentNumber: vi.fn(async () => "RET-1") }));

import { reverseSimpleReturnEffects } from "@/lib/returns-simple";

/** A store that refuses to delete a journal entry: the old code did exactly that. */
const txWith = (entries: { referenceType?: string }[]) => ({
  journalEntry: {
    // Answers the reference it is asked for: the close-out reads the document's
    // own entries and the reversals already beside them, and a stub that returns
    // the same rows to both questions doubles the net.
    findMany: async (args?: { where?: { referenceType?: { in?: string[] } | string } }) => {
      const asked = args?.where?.referenceType;
      if (asked && typeof asked === "object" && Array.isArray(asked.in)) {
        return entries.filter((entry) => asked.in!.includes(entry.referenceType ?? ""));
      }
      if (typeof asked === "string") return entries.filter((entry) => entry.referenceType === asked);
      return entries;
    },
    deleteMany: async () => {
      throw new Error("a journal entry must never be deleted — reverse it instead");
    },
  },
});

const saleReturn = {
  id: "ret-1",
  returnNumber: "RET-2026-0004",
  companyId: "c1",
  type: "SALE_RETURN" as const,
  customerId: "cust-1",
  supplierId: null,
  productId: "prod-1",
  warehouseId: null,
  quantity: 1,
  total: 300,
};

describe("QA rule: rejecting or deleting a simple return reverses its entry", () => {
  it("keeps the original entry and posts a reversal that names the reason", async () => {
    posted.length = 0;
    await reverseSimpleReturnEffects(txWith([
      {
        referenceType: "RETURN",
        companyId: "c1",
        items: [
          { accountId: "sales-returns", debit: 300, credit: 0 },
          { accountId: "receivable", debit: 0, credit: 300 },
        ],
      },
    ]) as never, saleReturn, "user-1");

    expect(posted).toHaveLength(1);
    expect(posted[0].referenceType).toBe("RETURN_REVERSAL");
    expect(posted[0].referenceId).toBe("ret-1");
    expect(posted[0].description).toContain("RET-2026-0004");
    expect(posted[0].description).toContain("إلغاء أو حذف المرتجع");
    // Mirrored, so the credit note and its reversal net to zero.
    expect(posted[0].lines).toEqual([
      { accountId: "sales-returns", debit: 0, credit: 300 },
      { accountId: "receivable", debit: 300, credit: 0 },
    ]);
  });

  it("does nothing to the ledger when the return has no entry", async () => {
    posted.length = 0;
    await reverseSimpleReturnEffects(txWith([]) as never, saleReturn, "user-1");
    expect(posted).toHaveLength(0);
  });
});
