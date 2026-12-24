import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The payroll cancellation reverses real money: two journal entries, advance
 * schedules, loan installments, bonuses and penalties. These tests run the real
 * service against a fake Prisma so every reversal is actually exercised, rather
 * than mocking the function under test.
 */

const mocks = vi.hoisted(() => {
  const db: Record<string, any> = {
    payrollRun: { findUnique: vi.fn(), update: vi.fn() },
    journalEntry: { delete: vi.fn(), findMany: vi.fn(), create: vi.fn() },
    journalEntryItem: { deleteMany: vi.fn() },
    employeeAdvanceSchedule: { findMany: vi.fn(), update: vi.fn(), updateMany: vi.fn(), delete: vi.fn() },
    employeeAdvance: { updateMany: vi.fn() },
    loanInstallment: { findMany: vi.fn(), updateMany: vi.fn() },
    employeeLoan: { updateMany: vi.fn() },
    employeeBonus: { updateMany: vi.fn() },
    employeePenalty: { updateMany: vi.fn() },
    approvalLog: { create: vi.fn() },
    // The guard asks the treasury what actually left the box for this run.
    treasuryTransaction: { findMany: vi.fn(async () => []) },
    $transaction: vi.fn(),
  };
  return { db };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));

import { cancelPayrollRun } from "@/lib/services/hr/payroll-service";

const db = mocks.db;

const run = {
  id: "run1",
  companyId: "c1",
  status: "LOCKED",
  journalEntryId: "je-accrual",
  // Disbursed runs are intentionally blocked from cancellation until the payout is reversed first.
  disbursementJournalEntryId: null as string | null,
  Period: { month: 12, year: 2026, startDate: new Date("2026-12-01"), endDate: new Date("2026-12-31") },
  Items: [{ id: "item1", employeeId: "e1" }],
};

describe("cancelPayrollRun", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(db));
    db.payrollRun.findUnique.mockResolvedValue({ ...run });
    db.payrollRun.update.mockResolvedValue({ ...run, status: "DRAFT" });
    // First read: the schedules this run deducted. Second read: the parked
    // remainders in the following month.
    db.employeeAdvanceSchedule.findMany
      .mockResolvedValueOnce([{ id: "sch1", advanceId: "adv1", amount: 300, month: 12, year: 2026 }])
      .mockResolvedValueOnce([{ id: "sch1-deferred", advanceId: "adv1", amount: 200 }]);
    db.loanInstallment.findMany.mockResolvedValue([{ loanId: "loan1" }]);
    db.approvalLog.create.mockResolvedValue({ id: "log1" });
    // The service tolerates a missing journal row with .catch(), so the fakes
    // have to return promises like the real client does.
    db.journalEntryItem.deleteMany.mockResolvedValue({ count: 2 });
    db.journalEntry.delete.mockResolvedValue({ id: "je" });
    // The reversal path itself is covered by journal-reversal's own tests; here
    // the point is that cancelling never deletes what the ledger said.
    db.journalEntry.findMany.mockResolvedValue([]);
    db.employeeAdvanceSchedule.update.mockResolvedValue({});
    db.employeeAdvanceSchedule.delete.mockResolvedValue({});
    db.employeeAdvance.updateMany.mockResolvedValue({ count: 1 });
    db.loanInstallment.updateMany.mockResolvedValue({ count: 1 });
    db.employeeAdvanceSchedule.updateMany.mockResolvedValue({ count: 0 });
    db.employeeLoan.updateMany.mockResolvedValue({ count: 1 });
    db.employeeBonus.updateMany.mockResolvedValue({ count: 1 });
    db.employeePenalty.updateMany.mockResolvedValue({ count: 1 });
  });

  it("reverses the accrual entry instead of deleting it, and refuses cancelling a run whose cash is out", async () => {
    await cancelPayrollRun("run1", "u1", "اتعمل بالغلط");
    // Defect 39: cancelling deleted the accrual and the payout entries, so the
    // ledger lost the fact that a payroll had ever been approved. It now posts a
    // reversal that carries the reason and leaves the originals in place.
    expect(db.journalEntry.delete).not.toHaveBeenCalled();
    expect(db.journalEntryItem.deleteMany).not.toHaveBeenCalled();

    // A live payout voucher means the money is really out, so the sheet stays
    // locked until it is reversed. The refusal now measures the cash, not the
    // run's flags: a sheet whose voucher was deleted can be cancelled.
    db.treasuryTransaction.findMany
      .mockResolvedValueOnce([{ id: "v1", amount: 5000 }])
      .mockResolvedValueOnce([]);
    await expect(cancelPayrollRun("run1", "u1", "اتعمل بالغلط")).rejects.toMatchObject({
      code: "PAYROLL_ALREADY_PAID",
    });
  });

  it("gives an advance back whole: folds the deferred remainder into the deducted schedule", async () => {
    await cancelPayrollRun("run1", "u1", "اتعمل بالغلط");
    // The deducted row and the parked remainder are folded into one row that is
    // back to PENDING in the same write.
    expect(db.employeeAdvanceSchedule.update).toHaveBeenCalledWith({
      where: { id: "sch1" },
      data: { amount: 500, status: "PENDING", payrollItemId: null },
    });
    expect(db.employeeAdvanceSchedule.delete).toHaveBeenCalledWith({ where: { id: "sch1-deferred" } });
    expect(db.employeeAdvance.updateMany).toHaveBeenCalledWith({
      where: { payrollItemId: { in: ["item1"] } },
      data: { status: "APPROVED", payrollItemId: null },
    });
  });

  it("returns a paid loan installment to PENDING_PAY and reopens the loan", async () => {
    await cancelPayrollRun("run1", "u1", "اتعمل بالغلط");
    expect(db.loanInstallment.updateMany).toHaveBeenCalledWith({
      where: { payrollItemId: { in: ["item1"] }, status: "PAID" },
      data: { status: "PENDING_PAY", paidDate: null, paidMonth: null, paidYear: null, payrollItemId: null },
    });
    expect(db.employeeLoan.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ["loan1"] }, status: "COMPLETED" },
      data: { status: "APPROVED" },
    });
  });

  it("reads every schedule in two queries and folds only the split ones one by one", async () => {
    db.payrollRun.findUnique.mockResolvedValue({
      ...run,
      Items: [
        { id: "item1", employeeId: "e1" },
        { id: "item2", employeeId: "e2" },
        { id: "item3", employeeId: "e3" },
      ],
    });
    db.employeeAdvanceSchedule.findMany
      .mockReset()
      .mockResolvedValueOnce([
        { id: "sch1", advanceId: "adv1", amount: 300 },
        { id: "sch2", advanceId: "adv2", amount: 400 },
        { id: "sch3", advanceId: "adv3", amount: 500 },
      ])
      // Only adv1 had its schedule split; the other two are whole.
      .mockResolvedValueOnce([{ id: "sch1-deferred", advanceId: "adv1", amount: 200 }]);

    await cancelPayrollRun("run1", "u1", "اتعمل بالغلط");

    // One query for the deducted rows, one for the parked remainders — not one per row.
    expect(db.employeeAdvanceSchedule.findMany).toHaveBeenCalledTimes(2);
    expect(db.employeeAdvanceSchedule.update).toHaveBeenCalledTimes(1);
    expect(db.employeeAdvanceSchedule.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ["sch2", "sch3"] } },
      data: { status: "PENDING", payrollItemId: null },
    });
  });

  it("unlinks bonuses and penalties from the payslips", async () => {
    await cancelPayrollRun("run1", "u1", "اتعمل بالغلط");
    expect(db.employeeBonus.updateMany).toHaveBeenCalledWith({
      where: { payrollItemId: { in: ["item1"] } },
      data: { payrollItemId: null },
    });
    expect(db.employeePenalty.updateMany).toHaveBeenCalledWith({
      where: { payrollItemId: { in: ["item1"] } },
      data: { payrollItemId: null },
    });
  });

  it("keeps the run, back in draft, with every approval and payment field cleared", async () => {
    await cancelPayrollRun("run1", "u1", "اتعمل بالغلط");
    expect(db.payrollRun.update).toHaveBeenCalledWith({
      where: { id: "run1" },
      data: expect.objectContaining({
        status: "DRAFT",
        approvedBy: null,
        lockedBy: null,
        journalEntryId: null,
        totalPaid: 0,
        disbursedAt: null,
        disbursementJournalEntryId: null,
      }),
    });
    expect(db.approvalLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: "CANCEL_PAYROLL_RUN",
        entityType: "PayrollRun",
        entityId: "run1",
        notes: "اتعمل بالغلط",
      }),
    });
  });

  it("refuses to cancel without a written reason", async () => {
    await expect(cancelPayrollRun("run1", "u1", "  ")).rejects.toThrow();
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("gives the transaction room for the whole reversal", async () => {
    await cancelPayrollRun("run1", "u1", "اتعمل بالغلط");
    const options = db.$transaction.mock.calls[0]?.[1] as { timeout?: number } | undefined;
    expect(options?.timeout).toBeGreaterThanOrEqual(60_000);
  });
});
