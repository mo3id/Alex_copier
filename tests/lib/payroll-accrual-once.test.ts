import { describe, expect, it, vi } from "vitest";

const posted: { lines: { accountId: string; debit: number; credit: number }[] }[] = [];
let reversals = 0;

vi.mock("@/lib/accounting/journal", () => ({
  AccountingError: class AccountingError extends Error {},
  postJournalEntry: vi.fn(async (_tx: unknown, input: { lines: { accountId: string; debit: number; credit: number }[] }) => {
    posted.push({ lines: input.lines });
    return `je-${posted.length}`;
  }),
}));

vi.mock("@/lib/journal-reversal", () => ({
  closeOutJournalEntries: vi.fn(async () => {
    reversals += 1;
    return false;
  }),
}));

vi.mock("@/lib/audit", () => ({ auditEntryDeletion: vi.fn() }));

import { postPayrollRunJournal } from "@/lib/hr-payroll-journal";

const chart = [
  { id: "acc-5101", code: "5101", name: "مصروف الرواتب والأجور" },
  { id: "acc-2101", code: "2101", name: "مستحقات العاملين - أجور مستحقة" },
  { id: "acc-2002", code: "2002", name: "مستحقات العاملين / الرواتب الدائنة" },
];

const run = {
  id: "run-1",
  companyId: "company1",
  date: new Date("2026-12-21"),
  totalGross: 5000,
  totalAdvances: 0,
  totalLoanInstallments: 0,
  label: "كشف استثنائي — شهر 12/2026",
};

const makeTx = () => ({
  account: {
    findFirst: async ({ where }: { where: { code?: string; OR?: { name: { contains: string } }[] } }) => {
      if (where.code) {
        const hit = chart.find((a) => a.code === where.code);
        return hit ? { id: hit.id } : null;
      }
      const needle = where.OR?.[0]?.name?.contains ?? "";
      const hit = chart.find((a) => a.name.includes(needle));
      return hit ? { id: hit.id } : null;
    },
  },
  journalEntry: {
    findMany: async () =>
      posted.map((entry, index) => ({
        id: `je-${index + 1}`,
        items: entry.lines.map((line) => ({ accountId: line.accountId, debit: line.debit ?? 0, credit: line.credit ?? 0 })),
      })),
  },
  payrollRun: { update: async () => ({}) },
});

// The chart the live company actually has: 2101 «مستحقات العاملين - أجور مستحقة»
// and 2002 «مستحقات العاملين / الرواتب الدائنة». Both names carry
// «مستحقات العاملين», and 2101 also carries «أجور مستحقة», which is why the old
// name order picked 2101 while the lock posted 2002.
describe("عيب G — الكشف بيرحّل استحقاق واحد على 2002 من الأول", () => {
  it("books the accrual on 2002 «أجور مستحقة», not 2101 «مستحقات العاملين»", async () => {
    posted.length = 0;
    reversals = 0;
    await postPayrollRunJournal(makeTx() as never, run);

    expect(posted).toHaveLength(1);
    const lines = posted[0].lines;
    expect(lines.find((l) => l.accountId === "acc-2002")?.credit).toBe(5000);
    expect(lines.some((l) => l.accountId === "acc-2101")).toBe(false);
    expect(lines.find((l) => l.accountId === "acc-5101")?.debit).toBe(5000);
    // The close-out is asked once and finds nothing to reverse on a fresh run.
    expect(reversals).toBe(1);
  });

  it("does not reverse and re-post when the run is posted again with the same numbers", async () => {
    const before = posted.length;
    const closeOutsBefore = reversals;
    await postPayrollRunJournal(makeTx() as never, run);

    expect(posted).toHaveLength(before);
    // It returns before the close-out, so not even a no-op reversal is asked for.
    expect(reversals).toBe(closeOutsBefore);
  });

  it("still rebuilds when the numbers changed", async () => {
    const before = posted.length;
    await postPayrollRunJournal(makeTx() as never, { ...run, totalGross: 5200 });

    expect(posted).toHaveLength(before + 1);
    expect(reversals).toBe(2);
    expect(posted[posted.length - 1].lines.find((l) => l.accountId === "acc-2002")?.credit).toBe(5200);
  });
});
