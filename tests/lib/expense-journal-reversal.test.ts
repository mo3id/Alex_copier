import { describe, expect, it, vi } from "vitest";

const posted: { referenceType: string; referenceId: string; description: string; lines: unknown[] }[] = [];

vi.mock("@/lib/accounting/journal", () => ({
  AccountingError: class AccountingError extends Error {},
  postJournalEntry: vi.fn(async (_tx: unknown, input: { referenceType: string; referenceId: string; description: string; lines: unknown[] }) => {
    posted.push(input);
    return "je-rev";
  }),
  resolveAccountId: vi.fn(async () => "acc"),
}));

import { deleteExpenseJournal } from "@/lib/expense-journal";

/** A store that refuses to delete a journal entry: the old code did exactly that. */
const txWith = (entries: unknown[]) => ({
  journalEntry: {
    findMany: async () => entries,
    deleteMany: async () => {
      throw new Error("a journal entry must never be deleted — reverse it instead");
    },
  },
});

describe("QA rule: editing or deleting an expense voucher reverses its entry", () => {
  it("keeps the original entry and posts a mirrored reversal with the reason", async () => {
    posted.length = 0;
    await deleteExpenseJournal(txWith([
      {
        companyId: "company2",
        items: [
          { accountId: "admin-expense", debit: 100, credit: 0 },
          { accountId: "cash", debit: 0, credit: 100 },
        ],
      },
    ]) as never, "voucher-1", "company2", "عكس قيد مصروف — تعديل السند EXP-2026-0003");

    expect(posted).toHaveLength(1);
    expect(posted[0].referenceType).toBe("EXPENSE_JE_REVERSAL");
    expect(posted[0].referenceId).toBe("voucher-1");
    expect(posted[0].description).toContain("EXP-2026-0003");
    expect(posted[0].lines).toEqual([
      { accountId: "admin-expense", debit: 0, credit: 100 },
      { accountId: "cash", debit: 100, credit: 0 },
    ]);
  });

  it("posts nothing when the voucher has no entry", async () => {
    posted.length = 0;
    await deleteExpenseJournal(txWith([]) as never, "voucher-2", "company2");
    expect(posted).toHaveLength(0);
  });
});
