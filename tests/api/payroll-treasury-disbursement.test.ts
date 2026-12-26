import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Payroll is paid out of the company treasury, so the payout must credit the
 * treasury's own account and move that treasury's balance. The bug this covers:
 * the ledger credited the «حساب الخزينة / البنك» from the HR settings while the
 * cash box never moved, so the treasury screen and the ledger drifted apart with
 * every salary run and no voucher existed for the money.
 */

const mocks = vi.hoisted(() => {
  const db: Record<string, any> = {
    payrollRun: { findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    treasury: { findFirst: vi.fn() },
    // The payout voucher is linked back to its run after it posts.
    treasuryTransaction: { update: vi.fn() },
    account: { findFirst: vi.fn() },
    journalEntry: { create: vi.fn() },
    approvalLog: { create: vi.fn() },
  };
  db["$transaction"] = vi.fn();
  return {
    db,
    requireCompanyTreasury: vi.fn(),
    postTreasuryTransaction: vi.fn(),
    validatePayrollAccountMapping: vi.fn(),
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
vi.mock("@/lib/treasury", () => ({
  requireCompanyTreasury: mocks.requireCompanyTreasury,
  postTreasuryTransaction: mocks.postTreasuryTransaction,
}));
vi.mock("@/lib/services/hr/hr-settings-service", () => ({
  validatePayrollAccountMapping: mocks.validatePayrollAccountMapping,
  getCompanyHrSettings: vi.fn(),
  DEFAULT_TAX_BRACKETS: [],
}));
vi.mock("@/lib/audit", () => ({
  auditTransaction: (fn: (tx: unknown) => unknown) => fn(mocks.db),
  auditEntryDeletion: vi.fn(),
  claimAudit: vi.fn(),
  recordAudit: vi.fn(),
}));

import { disbursePayrollRun } from "@/lib/services/hr/payroll-service";

const db = mocks.db;

const run = {
  id: "run-treasury-1",
  companyId: "company-1",
  status: "LOCKED",
  totalNet: 5000,
  disbursedAt: null as Date | null,
  Period: { month: 12, year: 2026 },
};

const treasury = { id: "treasury-1", name: "خزينة الشركة", accountId: "acc-treasury" };

describe("disbursePayrollRun - the treasury is the path", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.payrollRun.findUnique.mockResolvedValue({ ...run });
    db.treasury.findFirst.mockResolvedValue(treasury);
    mocks.requireCompanyTreasury.mockResolvedValue(treasury);
    db.account.findFirst.mockResolvedValue({ id: "acc-treasury", name: "الخزينة" });
    db.journalEntry.create.mockResolvedValue({ id: "je-payout-1" });
    db.payrollRun.update.mockResolvedValue({ ...run });
    db.payrollRun.updateMany.mockResolvedValue({ count: 1 });
    db.approvalLog.create.mockResolvedValue({ id: "log-1" });
    db["$transaction"].mockImplementation((fn: (tx: unknown) => unknown) => fn(db));
    // The HR settings point the payout at a BANK account. That must not be the
    // account credited once the treasury is the thing that pays.
    mocks.validatePayrollAccountMapping.mockResolvedValue({
      accountIds: { salariesPayable: "acc-salaries-payable", treasury: "acc-bank-in-settings" },
    });
    mocks.postTreasuryTransaction.mockResolvedValue({ id: "tx-1" });
  });

  it("credits the treasury's own account, not the bank account in settings", async () => {
    await disbursePayrollRun({ runId: run.id, actorId: "user-1" });

    const items = db.journalEntry.create.mock.calls[0][0].data.items.create;
    expect(items).toContainEqual({ accountId: "acc-treasury", debit: 0, credit: 5000 });
    expect(items).toContainEqual({ accountId: "acc-salaries-payable", debit: 5000, credit: 0 });
    expect(items.some((line: { accountId: string }) => line.accountId === "acc-bank-in-settings")).toBe(false);
  });

  it("moves the treasury's own balance and records the payout as cash", async () => {
    await disbursePayrollRun({ runId: run.id, actorId: "user-1" });

    expect(mocks.postTreasuryTransaction).toHaveBeenCalledTimes(1);
    const posted = mocks.postTreasuryTransaction.mock.calls[0][1];
    expect(posted.treasuryId).toBe("treasury-1");
    expect(posted.direction).toBe("OUT");
    expect(posted.amount).toBe(5000);
    expect(posted.companyId).toBe("company-1");

    const updated = db.payrollRun.update.mock.calls[0][0].data;
    expect(updated.disbursementMethod).toBe("CASH");
    expect(updated.treasuryAccountId).toBe("acc-treasury");
    expect(updated.disbursementJournalEntryId).toBe("je-payout-1");
  });

  it("pays a sheet once even when two clicks both read it as unpaid", async () => {
    // Both requests pass the `disbursedAt` check above the transaction, because
    // neither had written it yet. The claim inside the transaction is what makes
    // the second one lose, so only one payout voucher is ever posted.
    db.payrollRun.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });

    const results = await Promise.allSettled([
      disbursePayrollRun({ runId: run.id, actorId: "user-1" }),
      disbursePayrollRun({ runId: run.id, actorId: "user-2" }),
    ]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(String(rejected.reason?.message ?? rejected.reason)).toMatch(/صرف/);
    expect(mocks.postTreasuryTransaction).toHaveBeenCalledTimes(1);
    expect(db.journalEntry.create).toHaveBeenCalledTimes(1);
  });

  it("claims the payout before anything is posted", async () => {
    await disbursePayrollRun({ runId: run.id, actorId: "user-1" });

    const claim = db.payrollRun.updateMany.mock.calls[0][0];
    expect(claim.where).toEqual({ id: run.id, disbursedAt: null });
    // The claim has to happen before the voucher exists, or the second request
    // would post its own payout before finding out it lost.
    const claimOrder = db.payrollRun.updateMany.mock.invocationCallOrder[0];
    const voucherOrder = mocks.postTreasuryTransaction.mock.invocationCallOrder[0];
    expect(claimOrder).toBeLessThan(voucherOrder);
  });

  it("refuses to pay when the company has no treasury", async () => {
    mocks.requireCompanyTreasury.mockResolvedValue(null);

    await expect(disbursePayrollRun({ runId: run.id, actorId: "user-1" })).rejects.toThrow(/خزينة/);
    expect(db.journalEntry.create).not.toHaveBeenCalled();
    expect(mocks.postTreasuryTransaction).not.toHaveBeenCalled();
  });

  it("refuses when the treasury is not linked to an account in the chart", async () => {
    mocks.requireCompanyTreasury.mockResolvedValue({ id: "treasury-1", name: "خزينة", accountId: null });
    mocks.validatePayrollAccountMapping.mockResolvedValue({
      accountIds: { salariesPayable: "acc-salaries-payable", treasury: null },
    });

    await expect(disbursePayrollRun({ runId: run.id, actorId: "user-1" })).rejects.toThrow(/دليل الحسابات/);
    expect(mocks.postTreasuryTransaction).not.toHaveBeenCalled();
  });
});
