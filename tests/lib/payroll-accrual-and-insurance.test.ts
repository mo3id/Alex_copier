import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * D50/D51 — the accrual and the insurance policy.
 *
 * D50: approving a payroll run posts the accrual (expense / payables) and never
 * touches a cash box. It used to demand a treasury account too, so a company
 * whose box was not linked yet could never approve a sheet — payroll never
 * reached the books at all, and the sheet sat on «مسودة» for ever.
 *
 * D51: the two insurance shares were hard-coded zeros. A company with an 11%
 * employee share and an 18.75% company share configured paid every employee
 * their full gross and never booked the company's share as a cost.
 */

const mocks = vi.hoisted(() => {
  const tx = {
    journalEntry: { findMany: vi.fn(async () => []), create: vi.fn(async () => ({ id: "je-accrual-1" })) },
    payrollRun: { update: vi.fn(async () => ({ id: "pr1" })) },
    account: { findFirst: vi.fn() },
  };
  const db = {
    payrollRun: { findUnique: vi.fn(), update: vi.fn() },
    account: { count: vi.fn(async () => 4) },
    $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  return {
    db,
    tx,
    validatePayrollAccountMapping: vi.fn(),
    postPayrollRunJournal: vi.fn(async () => {}),
    postJournalEntry: vi.fn(async () => "je-posted-1"),
    closeOutJournalEntries: vi.fn(async () => false),
    auditEntryDeletion: vi.fn(),
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
vi.mock("@/lib/services/hr/hr-settings-service", () => ({
  validatePayrollAccountMapping: mocks.validatePayrollAccountMapping,
  getCompanyHrSettings: vi.fn(),
  DEFAULT_TAX_BRACKETS: [],
}));
vi.mock("@/lib/hr-payroll-journal", () => ({
  postPayrollRunJournal: mocks.postPayrollRunJournal,
  deletePayrollRunJournal: vi.fn(),
  PAYROLL_JE_REF: "PAYROLL_RUN",
}));
vi.mock("@/lib/accounting/journal", () => ({
  postJournalEntry: mocks.postJournalEntry,
  AccountingError: class AccountingError extends Error {
    code: string;
    status: number;
    constructor(message: string, code = "ACCOUNTING_ERROR", status = 400) {
      super(message);
      this.code = code;
      this.status = status;
    }
  },
}));
vi.mock("@/lib/journal-reversal", () => ({ closeOutJournalEntries: mocks.closeOutJournalEntries }));
vi.mock("@/lib/audit", () => ({
  auditTransaction: (fn: (t: unknown) => unknown) => fn(mocks.tx),
  auditEntryDeletion: mocks.auditEntryDeletion,
  claimAudit: vi.fn(),
  recordAudit: vi.fn(),
}));

import { approvePayrollRun, computeSocialInsurance } from "@/lib/services/hr/payroll-service";

const run = {
  id: "pr1",
  companyId: "company3",
  status: "DRAFT",
  totalGross: 10000,
  totalNet: 10000,
  totalAdvances: 0,
  totalLoanInstallments: 0,
  totalPenalties: 0,
  totalAbsenceDeductions: 0,
  totalLateDeductions: 0,
  totalEmployeeInsurance: 1100,
  totalCompanyInsurance: 1875,
  calculatedAt: new Date("2026-12-01T00:00:00Z"),
  scopeKey: "MONTHLY",
  Period: { month: 12, year: 2026 },
};

describe("computeSocialInsurance — the policy is what pays", () => {
  const policy = {
    insuranceEnabled: true,
    insuranceEmployeeRate: 11,
    insuranceCompanyRate: 18.75,
    insuranceMinSalary: 2000,
    insuranceMaxSalary: 12600,
  };

  it("charges both shares on the basic salary", () => {
    expect(computeSocialInsurance(policy, 5000)).toEqual({ employee: 550, company: 937.5 });
  });

  it("lifts a low salary up to the policy floor", () => {
    expect(computeSocialInsurance(policy, 1500)).toEqual({ employee: 220, company: 375 });
  });

  it("caps a high salary at the policy ceiling", () => {
    expect(computeSocialInsurance(policy, 30000)).toEqual({ employee: 1386, company: 2362.5 });
  });

  it("takes nothing while the policy is switched off", () => {
    expect(computeSocialInsurance({ ...policy, insuranceEnabled: false }, 5000)).toEqual({ employee: 0, company: 0 });
  });
});

describe("approvePayrollRun — the accrual does not need a cash box", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.db.payrollRun.findUnique.mockResolvedValue({ ...run });
    mocks.db.payrollRun.update.mockResolvedValue({ ...run, status: "APPROVED" });
    mocks.validatePayrollAccountMapping.mockResolvedValue({
      isValid: true,
      missingAccounts: [],
      accountIds: {
        payrollExpense: "acc-expense",
        salariesPayable: "acc-payable",
        advances: "acc-advances",
        socialInsurance: "acc-insurance",
      },
    });
  });

  it("asks the mapping check for the accrual accounts only", async () => {
    await approvePayrollRun(run.id, "user-1");

    expect(mocks.validatePayrollAccountMapping).toHaveBeenCalledWith("company3", { requireTreasury: false });
  });

  it("posts the accrual with both insurance shares and the insurance account", async () => {
    await approvePayrollRun(run.id, "user-1");

    expect(mocks.postPayrollRunJournal).toHaveBeenCalledTimes(1);
    const posted = mocks.postPayrollRunJournal.mock.calls[0][1];
    expect(posted.totalEmployeeInsurance).toBe(1100);
    expect(posted.totalCompanyInsurance).toBe(1875);
    expect(posted.insuranceAccountId).toBe("acc-insurance");
    expect(mocks.tx.payrollRun.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: "APPROVED" }) }),
    );
  });

  it("still refuses when an accrual account itself is missing", async () => {
    mocks.validatePayrollAccountMapping.mockResolvedValue({
      isValid: false,
      missingAccounts: ["حساب مصروف الرواتب والأجور (Payroll Expense)"],
      accountIds: {},
    });

    await expect(approvePayrollRun(run.id, "user-1")).rejects.toThrow(/حسابات الرواتب/);
    expect(mocks.postPayrollRunJournal).not.toHaveBeenCalled();
  });
});
