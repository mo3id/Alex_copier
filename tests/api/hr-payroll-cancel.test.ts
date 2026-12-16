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
    journalEntry: { delete: vi.fn() },
    journalEntryItem: { deleteMany: vi.fn() },
    employeeAdvanceSchedule: { findMany: vi.fn(), findFirst: vi.fn(), update: vi.fn(), delete: vi.fn() },
    employeeAdvance: { updateMany: vi.fn() },
    loanInstallment: { findMany: vi.fn(), updateMany: vi.fn() },
    employeeLoan: { findUnique: vi.fn(), update: vi.fn() },
    employeeBonus: { updateMany: vi.fn() },
    employeePenalty: { updateMany: vi.fn() },
    approvalLog: { create: vi.fn() },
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
  disbursementJournalEntryId: "je-payment",
  Period: { month: 12, year: 2026, startDate: new Date("2026-12-01"), endDate: new Date("2026-12-31") },
  Items: [{ id: "item1", employeeId: "e1" }],
};

describe("cancelPayrollRun", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(db));
    db.payrollRun.findUnique.mockResolvedValue({ ...run });
    db.payrollRun.update.mockResolvedValue({ ...run, status: "DRAFT" });
    db.employeeAdvanceSchedule.findMany.mockResolvedValue([
      { id: "sch1", advanceId: "adv1", amount: 300, month: 12, year: 2026 },
    ]);
    // The split remainder the lock parked in the following month.
    db.employeeAdvanceSchedule.findFirst.mockResolvedValue({ id: "sch1-deferred", amount: 200 });
    db.loanInstallment.findMany.mockResolvedValue([{ id: "inst1", loanId: "loan1" }]);
    db.employeeLoan.findUnique.mockResolvedValue({ id: "loan1", status: "COMPLETED" });
    db.approvalLog.create.mockResolvedValue({ id: "log1" });
    // The service tolerates a missing journal row with .catch(), so the fakes
    // have to return promises like the real client does.
    db.journalEntryItem.deleteMany.mockResolvedValue({ count: 2 });
    db.journalEntry.delete.mockResolvedValue({ id: "je" });
    db.employeeAdvanceSchedule.update.mockResolvedValue({});
    db.employeeAdvanceSchedule.delete.mockResolvedValue({});
    db.employeeAdvance.updateMany.mockResolvedValue({ count: 1 });
    db.loanInstallment.updateMany.mockResolvedValue({ count: 1 });
    db.employeeLoan.update.mockResolvedValue({});
    db.employeeBonus.updateMany.mockResolvedValue({ count: 1 });
    db.employeePenalty.updateMany.mockResolvedValue({ count: 1 });
  });

  it("deletes both journal entries the run posted", async () => {
    await cancelPayrollRun("run1", "u1", "اتعمل بالغلط");
    expect(db.journalEntry.delete).toHaveBeenCalledWith({ where: { id: "je-accrual" } });
    expect(db.journalEntry.delete).toHaveBeenCalledWith({ where: { id: "je-payment" } });
  });

  it("gives an advance back whole: folds the deferred remainder into the deducted schedule", async () => {
    await cancelPayrollRun("run1", "u1", "اتعمل بالغلط");
    expect(db.employeeAdvanceSchedule.update).toHaveBeenCalledWith({
      where: { id: "sch1" },
      data: { amount: 500 },
    });
    expect(db.employeeAdvanceSchedule.delete).toHaveBeenCalledWith({ where: { id: "sch1-deferred" } });
    expect(db.employeeAdvanceSchedule.update).toHaveBeenCalledWith({
      where: { id: "sch1" },
      data: { status: "PENDING", payrollItemId: null },
    });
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
    expect(db.employeeLoan.update).toHaveBeenCalledWith({ where: { id: "loan1" }, data: { status: "APPROVED" } });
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
