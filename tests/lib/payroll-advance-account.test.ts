import { describe, expect, it, vi } from "vitest";

const posted: { lines: { accountId: string; debit: number; credit: number }[] }[] = [];

vi.mock("@/lib/accounting/journal", () => ({
  AccountingError: class AccountingError extends Error {},
  postJournalEntry: vi.fn(async (_tx: unknown, input: { lines: { accountId: string; debit: number; credit: number }[] }) => {
    posted.push({ lines: input.lines });
    return "je-1";
  }),
}));

vi.mock("@/lib/audit", () => ({ auditEntryDeletion: vi.fn() }));

import { postPayrollRunJournal } from "@/lib/hr-payroll-journal";

const accounts = [
  { id: "acc-5101", code: "5101", name: "مصروف الرواتب والأجور" },
  { id: "acc-2002", code: "2002", name: "أجور مستحقة" },
  // The store answers in this order, which is how the old lookup found 1201
  // first: both names contain «سلف», so whichever comes back first wins.
  { id: "acc-1201", code: "1201", name: "سلف الموظفين" },
  { id: "acc-1300", code: "1300", name: "سلف وعهد الموظفين" },
];

const tx = {
  account: {
    findFirst: async ({ where }: { where: { code?: string; OR?: { name: { contains: string } }[] } }) => {
      if (where.code) {
        const hit = accounts.find((a) => a.code === where.code);
        return hit ? { id: hit.id } : null;
      }
      const needle = where.OR?.[0]?.name?.contains ?? "";
      const hit = accounts.find((a) => a.name.includes(needle));
      return hit ? { id: hit.id } : null;
    },
  },
  journalEntry: { findMany: async () => [] },
  payrollRun: { update: async () => ({}) },
};

describe("QA rule: a payroll deduction closes the advance on the account that booked it", () => {
  it("credits 1300 سلف وعهد الموظفين, not 1201", async () => {
    posted.length = 0;
    await postPayrollRunJournal(tx as never, {
      id: "run-1",
      companyId: "company2",
      date: new Date("2026-12-21"),
      totalGross: 6000,
      totalAdvances: 1000,
      totalLoanInstallments: 0,
      label: "شهر 12/2026",
    });

    const lines = posted[0].lines;
    const advance = lines.find((l) => l.accountId === "acc-1300");
    expect(advance?.accountId).toBe("acc-1300");
    expect(advance?.credit).toBe(1000);
    expect(Number(advance?.debit ?? 0)).toBe(0);
    expect(lines.some((l) => l.accountId === "acc-1201")).toBe(false);
  });
});
