import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A payroll run that was locked twice could post its accrual twice, and a run
 * whose accrual was posted by the approval step stayed «معتمد» on the screen so
 * the lock button never went away. One sheet, one entry — locked once, and the
 * status written in the same transaction as the entry.
 */

const mocks = vi.hoisted(() => {
  const journals: any[] = [];
  const updates: any[] = [];
  const db: Record<string, any> = {
    payrollRun: {
      findUnique: vi.fn(),
      update: vi.fn(async ({ data }: any) => {
        updates.push(data);
        return { id: "run1", ...data };
      }),
    },
    journalEntry: {
      findMany: vi.fn(async () => []),
      create: vi.fn(async ({ data }: any) => {
        const row = { id: `je${journals.length + 1}`, ...data, items: data.items?.create ?? [] };
        journals.push(row);
        return row;
      }),
    },
    approvalLog: { create: vi.fn(async () => ({ id: "log1" })) },
    account: { findFirst: vi.fn(async () => null) },
  };
  db["$transaction"] = vi.fn();
  return { db, journals, updates, validatePayrollAccountMapping: vi.fn() };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
vi.mock("@/lib/audit", () => ({
  auditTransaction: (fn: (tx: unknown) => unknown) => fn(mocks.db),
  auditEntryDeletion: vi.fn(),
  claimAudit: vi.fn(),
  recordAudit: vi.fn(),
}));
vi.mock("@/lib/treasury", () => ({ postTreasuryTransaction: vi.fn(), requireCompanyTreasury: vi.fn() }));
vi.mock("@/lib/journal-reversal", () => ({
  reverseJournalEntryById: vi.fn(),
  closeOutJournalEntries: vi.fn(async () => []),
}));
vi.mock("@/lib/chart-of-accounts", () => ({ ensureStandardAccounts: vi.fn(async () => ({})) }));
vi.mock("@/lib/hr-payroll-journal", () => ({
  postPayrollRunJournal: vi.fn(),
  PAYROLL_JE_REF: "PayrollRun",
}));
vi.mock("@/lib/services/hr/hr-settings-service", () => ({
  validatePayrollAccountMapping: mocks.validatePayrollAccountMapping,
  getCompanyHrSettings: vi.fn(async () => ({})),
  DEFAULT_TAX_BRACKETS: [],
}));

const { lockPayrollRun, approvePayrollRun } = await import("@/lib/services/hr/payroll-service");

const runRow = (overrides: Record<string, unknown> = {}) => ({
  id: "run1",
  companyId: "co1",
  status: "APPROVED",
  label: "كشف ديسمبر",
  date: new Date("2026-12-31"),
  Period: { month: 12, year: 2026 },
  Items: [],
  totalGross: 3000,
  totalNet: 3000,
  totalAdvances: 0,
  totalLoanInstallments: 0,
  totalEmployeeInsurance: 0,
  totalCompanyInsurance: 0,
  totalTax: 0,
  totalPenalties: 0,
  totalAbsenceDeductions: 0,
  totalLateDeductions: 0,
  approvedBy: null,
  approvedAt: null,
  lockedBy: null,
  lockedAt: null,
  journalEntryId: null,
  ...overrides,
});

describe("a payroll run is locked once, and says so", () => {
  beforeEach(() => {
    mocks.journals.length = 0;
    mocks.updates.length = 0;
    mocks.db.journalEntry.findMany.mockResolvedValue([]);
    mocks.db.payrollRun.findUnique.mockResolvedValue(runRow());
    mocks.validatePayrollAccountMapping.mockResolvedValue({
      isValid: true,
      accountIds: { payrollExpense: "acc-exp", salariesPayable: "acc-pay" },
      missingAccounts: [],
    });
  });

  it("writes LOCKED with who and when, in the same transaction as the entry", async () => {
    await lockPayrollRun("run1", "user1");
    expect(mocks.journals).toHaveLength(1);
    const locked = mocks.updates.find((update) => update.status === "LOCKED");
    expect(locked).toBeTruthy();
    expect(locked.lockedBy).toBe("user1");
    expect(locked.lockedAt).toBeInstanceOf(Date);
  });

  it("refuses a second lock and posts nothing more", async () => {
    mocks.db.payrollRun.findUnique.mockResolvedValue(runRow({ status: "LOCKED", journalEntryId: "je1" }));
    await expect(lockPayrollRun("run1", "user1")).rejects.toThrow();
    expect(mocks.journals).toHaveLength(0);
  });

  it("keeps one entry when the approval already posted the accrual", async () => {
    // Approving posts the accrual, so a run can arrive here with an entry and a
    // status of APPROVED. Locking keeps that entry and only marks the run.
    mocks.db.payrollRun.findUnique.mockResolvedValue(runRow({ journalEntryId: "je-existing" }));
    mocks.db.journalEntry.findMany.mockResolvedValue([
      {
        id: "je-existing",
        items: [
          { accountId: "acc-exp", debit: 3000, credit: 0 },
          { accountId: "acc-pay", debit: 0, credit: 3000 },
        ],
      },
    ]);
    await lockPayrollRun("run1", "user1");
    expect(mocks.journals).toHaveLength(0);
    expect(mocks.updates.some((update) => update.status === "LOCKED")).toBe(true);
  });

  it("refuses to approve when the payroll accounts are incomplete, and posts nothing", async () => {
    // Approving posts the accrual, and the lock then validates the same
    // accounts. With a missing treasury account the sheet was posted but never
    // locked: an entry in the books and a run stuck on «معتمد».
    mocks.validatePayrollAccountMapping.mockResolvedValue({
      isValid: false,
      accountIds: {},
      missingAccounts: ["حساب الخزينة / البنك"],
    });
    mocks.db.payrollRun.findUnique.mockResolvedValue(runRow({ status: "CALCULATED" }));
    mocks.db.account = { count: vi.fn(async () => 4) };
    await expect(approvePayrollRun("run1", "user1")).rejects.toThrow(/حسابات الرواتب/);
    expect(mocks.journals).toHaveLength(0);
  });
});
