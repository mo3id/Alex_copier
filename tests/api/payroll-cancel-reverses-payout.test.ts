import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * D53 — a paid sheet could not be cancelled and its payout voucher could not be
 * deleted: the two screens pointed at each other and the accountant was stuck
 * with a test payroll that never left the books.
 *
 * The cancel now takes an explicit request to undo the payout: the voucher is
 * reversed with the cancel reason, the cash goes back into the box, and only
 * then is the sheet cancelled. Without that request the refusal stands, because
 * a cancel must never quietly put cash back on its own.
 */

const mocks = vi.hoisted(() => {
  const db: Record<string, any> = {
    payrollRun: { findUnique: vi.fn(), update: vi.fn() },
    journalEntry: { delete: vi.fn(), findMany: vi.fn(async () => []), create: vi.fn() },
    journalEntryItem: { deleteMany: vi.fn(async () => ({ count: 0 })) },
    employeeAdvanceSchedule: { findMany: vi.fn(async () => []), update: vi.fn(), updateMany: vi.fn(), delete: vi.fn() },
    employeeAdvance: { updateMany: vi.fn() },
    loanInstallment: { findMany: vi.fn(async () => []), updateMany: vi.fn() },
    employeeLoan: { updateMany: vi.fn() },
    employeeBonus: { updateMany: vi.fn() },
    employeePenalty: { updateMany: vi.fn() },
    approvalLog: { create: vi.fn(async () => ({ id: "log1" })) },
    treasuryTransaction: { findMany: vi.fn(), findFirst: vi.fn(async () => null) },
    $transaction: vi.fn(),
  };
  return { db, reverseTreasuryTransaction: vi.fn(async () => ({ id: "rev-1" })) };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
vi.mock("@/lib/treasury", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/treasury")>();
  return { ...actual, reverseTreasuryTransaction: mocks.reverseTreasuryTransaction };
});

import { cancelPayrollRun } from "@/lib/services/hr/payroll-service";

const db = mocks.db;

const paidRun = {
  id: "run-paid",
  companyId: "c1",
  status: "LOCKED",
  journalEntryId: "je-accrual",
  disbursedAt: new Date("2026-12-26T01:32:00Z"),
  disbursementJournalEntryId: "je-payout",
  totalPaid: 3000,
  Period: { month: 12, year: 2026, startDate: new Date("2026-12-01"), endDate: new Date("2026-12-31") },
  Items: [{ id: "item1", employeeId: "e1" }],
};

describe("cancelling a sheet that was already paid", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(db));
    db.payrollRun.findUnique.mockResolvedValue({ ...paidRun });
    db.payrollRun.update.mockResolvedValue({ ...paidRun, status: "DRAFT" });
    db.treasuryTransaction.findMany
      .mockResolvedValueOnce([{ id: "v1", amount: 3000 }])
      .mockResolvedValueOnce([]);
    db.treasuryTransaction.findFirst.mockResolvedValue(null);
  });

  it("refuses on its own, naming the money that is out", async () => {
    await expect(cancelPayrollRun("run-paid", "u1", "اتعمل بالغلط")).rejects.toMatchObject({
      code: "PAYROLL_ALREADY_PAID",
    });
    expect(mocks.reverseTreasuryTransaction).not.toHaveBeenCalled();
  });

  it("reverses the payout with the cancel reason when the caller asks for it", async () => {
    await cancelPayrollRun("run-paid", "u1", "اتعمل بالغلط", { reversePayout: true });

    expect(mocks.reverseTreasuryTransaction).toHaveBeenCalledTimes(1);
    const [, voucherId, actorId, reason] = mocks.reverseTreasuryTransaction.mock.calls[0];
    expect(voucherId).toBe("v1");
    expect(actorId).toBe("u1");
    expect(String(reason)).toContain("عكس صرف كشف رواتب ملغي");
    expect(String(reason)).toContain("اتعمل بالغلط");
    expect(db.payrollRun.update).toHaveBeenCalled();
  });

  it("does not reverse the same voucher twice", async () => {
    db.treasuryTransaction.findFirst.mockResolvedValue({ id: "rev-existing" });

    await cancelPayrollRun("run-paid", "u1", "اتعمل بالغلط", { reversePayout: true });

    expect(mocks.reverseTreasuryTransaction).not.toHaveBeenCalled();
  });
});
