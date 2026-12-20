import { describe, expect, it, vi } from "vitest";

const posted: { description: string; lines: unknown[] }[] = [];

vi.mock("@/lib/accounting/journal", () => ({
  postJournalEntry: vi.fn(async (_tx: unknown, input: { description: string; lines: unknown[] }) => {
    posted.push({ description: input.description, lines: input.lines });
    return "je-1";
  }),
  resolveAccountId: vi.fn(async () => "acc"),
}));

import { closeOutJournalEntries } from "@/lib/journal-reversal";

const txWith = (entries: unknown[]) => ({
  journalEntry: { findMany: async () => entries },
});

describe("QA rule: a rebuild reverses the net instead of deleting entries", () => {
  it("reverses what the old entry still says, per account", async () => {
    posted.length = 0;
    const ok = await closeOutJournalEntries(txWith([
      {
        companyId: "c1",
        items: [
          { accountId: "cash", debit: 300, credit: 0 },
          { accountId: "revenue", debit: 0, credit: 300 },
        ],
      },
    ]) as never, {
      referenceTypes: ["SALES_ORDER"],
      referenceId: "so-1",
      companyId: "c1",
      reason: "عكس قيد تعديل فاتورة بيع SO-2026-000001 من 300.00 إلى 150.00",
      reversalReferenceType: "SALES_ORDER_EDIT_REVERSAL",
    });

    expect(ok).toBe(true);
    expect(posted[0].description).toContain("من 300.00 إلى 150.00");
    expect(posted[0].lines).toEqual([
      { accountId: "cash", debit: 0, credit: 300 },
      { accountId: "revenue", debit: 300, credit: 0 },
    ]);
  });

  it("nets an entry and its earlier reversal to nothing, so a second edit does not double it", async () => {
    posted.length = 0;
    const ok = await closeOutJournalEntries(txWith([
      { companyId: "c1", items: [
        { accountId: "cash", debit: 300, credit: 0 },
        { accountId: "revenue", debit: 0, credit: 300 },
      ] },
      { companyId: "c1", items: [
        { accountId: "cash", debit: 0, credit: 300 },
        { accountId: "revenue", debit: 300, credit: 0 },
      ] },
    ]) as never, {
      referenceTypes: ["SALES_ORDER"],
      referenceId: "so-1",
      companyId: "c1",
      reason: "عكس قيد تعديل فاتورة بيع",
      reversalReferenceType: "SALES_ORDER_EDIT_REVERSAL",
    });

    expect(ok).toBe(false);
    expect(posted).toHaveLength(0);
  });

  it("does nothing when the document has no entry yet", async () => {
    posted.length = 0;
    const ok = await closeOutJournalEntries(txWith([]) as never, {
      referenceTypes: ["PurchaseOrder"],
      referenceId: "po-1",
      companyId: "c1",
      reason: "عكس قيد فاتورة شراء",
      reversalReferenceType: "PURCHASE_ORDER_REVERSAL",
    });
    expect(ok).toBe(false);
    expect(posted).toHaveLength(0);
  });
});
