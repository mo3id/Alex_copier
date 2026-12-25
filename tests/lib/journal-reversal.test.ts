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

type Row = { referenceType: string; companyId: string; items: { accountId: string; debit: number; credit: number }[] };

/** A transaction whose findMany answers the reference query it is given. */
const txWith = (rows: Row[]) => ({
  journalEntry: {
    findMany: async (args?: { where?: { referenceType?: { in?: string[] } | string } }) => {
      const asked = args?.where?.referenceType;
      if (asked && typeof asked === "object" && Array.isArray(asked.in)) {
        return rows.filter((row) => asked.in!.includes(row.referenceType));
      }
      if (typeof asked === "string") return rows.filter((row) => row.referenceType === asked);
      return rows;
    },
  },
});

const expenseEntry: Row = {
  referenceType: "EXPENSE_VOUCHER",
  companyId: "c1",
  items: [
    { accountId: "expense", debit: 75, credit: 0 },
    { accountId: "cash", debit: 0, credit: 75 },
  ],
};

const itsReversal: Row = {
  referenceType: "EXPENSE_VOUCHER_REVERSAL",
  companyId: "c1",
  items: [
    { accountId: "expense", debit: 0, credit: 75 },
    { accountId: "cash", debit: 75, credit: 0 },
  ],
};

describe("QA rule: a rebuild reverses the net instead of deleting entries", () => {
  it("reverses what the old entry still says, per account", async () => {
    posted.length = 0;
    const ok = await closeOutJournalEntries(txWith([
      {
        referenceType: "SALES_ORDER",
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
      { referenceType: "SALES_ORDER", companyId: "c1", items: [
        { accountId: "cash", debit: 300, credit: 0 },
        { accountId: "revenue", debit: 0, credit: 300 },
      ] },
      { referenceType: "SALES_ORDER_EDIT_REVERSAL", companyId: "c1", items: [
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

    // Nothing left to reverse, and the document's own entry is closed out — the
    // caller must not post a mirror entry on top of the reversal that is there.
    expect(ok).toBe(true);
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

describe("QA defect 24: deleting a treasury voucher closes its entry out", () => {
  it("posts the mirror of what the voucher's entries still hold, and says why", async () => {
    posted.length = 0;
    const ok = await closeOutJournalEntries(txWith([
      { referenceType: "TREASURY_TX", companyId: "c1", items: [
        { accountId: "cash", debit: 0, credit: 160 },
        { accountId: "suspense", debit: 160, credit: 0 },
      ] },
      { referenceType: "TREASURY_TX_REVERSAL", companyId: "c1", items: [
        { accountId: "cash", debit: 160, credit: 0 },
        { accountId: "suspense", debit: 0, credit: 160 },
      ] },
      { referenceType: "TREASURY_TX", companyId: "c1", items: [
        { accountId: "cash", debit: 100, credit: 0 },
        { accountId: "suspense", debit: 0, credit: 100 },
      ] },
    ]) as never, {
      referenceTypes: ["TREASURY_TX", "TREASURY_TX_REVERSAL"],
      referenceId: "tx-1",
      companyId: "c1",
      reason: "عكس قيد حذف السند PAY-2026-0013 — تيست ١",
      reversalReferenceType: "TREASURY_TX_DELETE_REVERSAL",
    });

    expect(ok).toBe(true);
    expect(posted[0].description).toContain("PAY-2026-0013");
    // The leftover +100 on cash is what the delete has to cancel.
    expect(posted[0].lines).toEqual([
      { accountId: "cash", debit: 0, credit: 100 },
      { accountId: "suspense", debit: 100, credit: 0 },
    ]);
  });
});

describe("D9: one reversal per document, never two", () => {
  it("refuses to reverse an entry a previous delete already reversed", async () => {
    posted.length = 0;
    const ok = await closeOutJournalEntries(txWith([expenseEntry, itsReversal]) as never, {
      referenceTypes: ["EXPENSE_VOUCHER"],
      referenceId: "voucher-1",
      companyId: "c1",
      reason: "حذف المصروف",
      reversalReferenceType: "EXPENSE_VOUCHER_REVERSAL",
    });

    expect(posted).toHaveLength(0);
    // True, so the caller knows the entry is closed out and posts no mirror.
    expect(ok).toBe(true);
  });

  it("still reverses a document whose first delete left its entry open", async () => {
    posted.length = 0;
    const ok = await closeOutJournalEntries(txWith([expenseEntry]) as never, {
      referenceTypes: ["EXPENSE_VOUCHER"],
      referenceId: "voucher-1",
      companyId: "c1",
      reason: "حذف المصروف",
      reversalReferenceType: "EXPENSE_VOUCHER_REVERSAL",
    });

    expect(ok).toBe(true);
    expect(posted[0].lines).toEqual([
      { accountId: "expense", debit: 0, credit: 75 },
      { accountId: "cash", debit: 75, credit: 0 },
    ]);
  });
});
