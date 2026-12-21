import { describe, expect, it, vi } from "vitest";

const posted: { referenceType: string; lines: unknown[] }[] = [];

vi.mock("@/lib/accounting/journal", () => ({
  AccountingError: class AccountingError extends Error {},
  postJournalEntry: vi.fn(async (_tx: unknown, input: { referenceType: string; lines: unknown[] }) => {
    posted.push({ referenceType: input.referenceType, lines: input.lines });
    return "je-1";
  }),
}));

vi.mock("@/lib/audit", () => ({ auditEntryDeletion: vi.fn() }));

import { deletePayrollRunJournal } from "@/lib/hr-payroll-journal";

/**
 * The store answers for whatever types are asked for. The test's job is to make
 * sure the reversal entry is one of them: leaving it out made a delete after a
 * cancel reverse the original accrual a second time.
 */
const txWith = (asked: string[][] , entries: unknown[]) => ({
  journalEntry: {
    findMany: async ({ where }: { where: { referenceType: { in: string[] } } }) => {
      asked.push(where.referenceType.in);
      return where.referenceType.in.includes("PAYROLL_RUN_REVERSAL") ? entries : entries.slice(0, 1);
    },
  },
  payrollRun: { update: async () => ({}) },
});

describe("QA rule: cancelling then deleting a payroll run does not reverse it twice", () => {
  it("includes the reversal entry in the net, so a second close-out posts nothing", async () => {
    posted.length = 0;
    const asked: string[][] = [];
    const accrual = {
      companyId: "company2",
      items: [
        { accountId: "salary-expense", debit: 6000, credit: 0 },
        { accountId: "salaries-payable", debit: 0, credit: 5000 },
        { accountId: "advances", debit: 0, credit: 1000 },
      ],
    };
    const reversal = {
      companyId: "company2",
      items: [
        { accountId: "salary-expense", debit: 0, credit: 6000 },
        { accountId: "salaries-payable", debit: 5000, credit: 0 },
        { accountId: "advances", debit: 1000, credit: 0 },
      ],
    };

    await deletePayrollRunJournal(txWith(asked, [accrual, reversal]) as never, "run-1", "company2");

    expect(asked[0]).toContain("PAYROLL_RUN_REVERSAL");
    // Accrual + reversal net to zero, so nothing new is posted.
    expect(posted).toHaveLength(0);
  });
});
