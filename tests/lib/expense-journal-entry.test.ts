import { beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({
  posted: [] as { description: string; referenceType?: string; referenceId?: string; lines: unknown[] }[],
  closedOut: [] as { reason: string }[],
}));

vi.mock("@/lib/accounting/journal", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/accounting/journal")>();
  return {
    ...actual,
    postJournalEntry: vi.fn(async (_tx: unknown, input: { description: string; referenceType?: string; referenceId?: string; lines: unknown[] }) => {
      calls.posted.push(input);
      return "je-1";
    }),
  };
});

vi.mock("@/lib/journal-reversal", () => ({
  closeOutJournalEntries: vi.fn(async (_tx: unknown, input: { reason: string }) => {
    calls.closedOut.push(input);
    return false;
  }),
}));

import { syncExpenseJournal } from "@/lib/expense-journal";
import { expenseEntryDescription } from "@/lib/treasury";

const tx = {
  account: {
    findFirst: vi.fn(async (args: { where: { code?: string } }) => ({ id: args.where.code === "5002" ? "expense" : "cash" })),
  },
};

beforeEach(() => {
  calls.posted.length = 0;
  calls.closedOut.length = 0;
  vi.clearAllMocks();
});

describe("an expense's journal entry", () => {
  it("goes through the journal's own numbering, not a JE-EXP- number of its own", async () => {
    await syncExpenseJournal(tx as never, {
      companyId: "c1",
      voucherId: "v1",
      date: new Date("2026-12-25T20:03:33.146Z"),
      amount: 75,
      description: "مصروف (إيجار): تيست 3 25/12 مصروف إيجار",
    });

    // One numbering path: postJournalEntry writes JE-2026-XXXXXXXX. The entry
    // used to be created here with `JE-EXP-MY3F4IQTBFKR3W`, a number no
    // accountant searching the JE-2026 series would ever find.
    expect(calls.posted).toHaveLength(1);
    expect(calls.posted[0]).toMatchObject({
      referenceType: "EXPENSE_VOUCHER",
      referenceId: "v1",
      description: "مصروف (إيجار): تيست 3 25/12 مصروف إيجار",
    });
    expect(calls.posted[0].lines).toEqual([
      { accountId: "expense", debit: 75, credit: 0 },
      { accountId: "cash", debit: 0, credit: 75 },
    ]);
  });

  it("says «مصروف» once", () => {
    expect(expenseEntryDescription("مصروف (إيجار): تيست 3 25/12", "PAY-2026-0001")).toBe("مصروف (إيجار): تيست 3 25/12");
    expect(expenseEntryDescription("إيجار المحل", "PAY-2026-0001")).toBe("مصروف — إيجار المحل");
    expect(expenseEntryDescription(null, "PAY-2026-0001")).toBe("مصروف — PAY-2026-0001");
  });

  it("posts nothing for a zero amount but still closes the old entry out", async () => {
    await syncExpenseJournal(tx as never, {
      companyId: "c1",
      voucherId: "v1",
      date: new Date(),
      amount: 0,
      description: "مصروف",
    });
    expect(calls.posted).toHaveLength(0);
    expect(calls.closedOut).toHaveLength(1);
  });
});
