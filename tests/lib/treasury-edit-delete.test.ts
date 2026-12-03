import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  TreasuryError,
  editTreasuryTransaction,
  softDeleteTreasuryTransaction,
} from "@/lib/treasury";

function createMockTx() {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    treasuryTransaction: {
      findUnique: vi.fn(),
      findFirst: vi.fn().mockResolvedValue(null),
      update: vi.fn(),
      create: vi.fn(),
      count: vi.fn().mockResolvedValue(0),
    },
    treasury: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    treasuryTransactionAudit: {
      create: vi.fn().mockResolvedValue({}),
    },
    expense: { deleteMany: vi.fn(), update: vi.fn(), create: vi.fn() },
    expenseCategory: { findUnique: vi.fn() },
    supplierPayment: { deleteMany: vi.fn(), update: vi.fn(), create: vi.fn() },
    customerPayment: { deleteMany: vi.fn(), update: vi.fn(), create: vi.fn() },
    customer: { update: vi.fn(), findUnique: vi.fn() },
    customerLedger: { upsert: vi.fn() },
    employeeAdvance: { findUnique: vi.fn(), update: vi.fn() },
    employeeAdvanceSchedule: { deleteMany: vi.fn() },
    employeeLoan: { update: vi.fn() },
    loanInstallment: { count: vi.fn().mockResolvedValue(0) },
    contract: { update: vi.fn(), findUnique: vi.fn() },
    payrollPeriod: { findFirst: vi.fn().mockResolvedValue(null) },
  };
  return tx;
}

describe("Task 2: Treasury voucher edit & soft delete", () => {
  let tx: ReturnType<typeof createMockTx>;

  beforeEach(() => {
    vi.clearAllMocks();
    tx = createMockTx();
  });

  it("edits unlinked voucher amount up and down and updates treasury balance + audit log", async () => {
    tx.treasuryTransaction.findUnique
      .mockResolvedValueOnce({
        id: "tx-1",
        companyId: "c1",
        treasuryId: "tr-1",
        voucherNumber: "PV-001",
        voucherType: "PAYMENT",
        direction: "OUT",
        partyType: "OTHER",
        amount: 500,
        transactionDate: new Date("2026-05-01"),
        description: "Old desc",
        status: "POSTED",
        isDeleted: false,
        reversedTransactionId: null,
        expenseCategoryId: null,
      })
      .mockResolvedValueOnce(null); // assertNotReversed

    tx.treasury.findUnique.mockResolvedValue({
      id: "tr-1",
      companyId: "c1",
      isActive: true,
      allowNegative: false,
      currentBalance: 1500, // after -500, original was 2000
    });
    tx.treasury.update.mockResolvedValue({});
    tx.treasuryTransaction.update.mockImplementation(async ({ data }) => ({ id: "tx-1", ...data }));

    const res = await editTreasuryTransaction(tx as never, "tx-1", "user-1", {
      amount: 800,
      reason: "تصحيح المبلغ",
    });

    // 1500 - (-500) + (-800) = 1200
    expect(tx.treasury.update).toHaveBeenCalledWith({
      where: { id: "tr-1" },
      data: { currentBalance: 1200 },
    });
    expect(tx.treasuryTransactionAudit.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          transactionId: "tx-1",
          action: "EDIT",
          actorId: "user-1",
          reason: "تصحيح المبلغ",
        }),
      }),
    );
    expect((res as { amount: number }).amount).toBe(800);
  });

  it("moves balance between treasuries when treasuryId changes", async () => {
    tx.treasuryTransaction.findUnique
      .mockResolvedValueOnce({
        id: "tx-2",
        companyId: "c1",
        treasuryId: "tr-1",
        voucherNumber: "RV-001",
        voucherType: "RECEIPT",
        direction: "IN",
        partyType: "OTHER",
        amount: 300,
        transactionDate: new Date("2026-05-01"),
        description: "Receipt",
        status: "POSTED",
        isDeleted: false,
        reversedTransactionId: null,
      })
      .mockResolvedValueOnce(null);

    tx.treasury.findUnique
      .mockResolvedValueOnce({ id: "tr-2", companyId: "c1", isActive: true, allowNegative: false, currentBalance: 1000 })
      .mockResolvedValueOnce({ id: "tr-1", companyId: "c1", isActive: true, allowNegative: false, currentBalance: 500 });
    tx.treasuryTransaction.update.mockImplementation(async ({ data }) => ({ id: "tx-2", ...data }));

    await editTreasuryTransaction(tx as never, "tx-2", "user-1", {
      treasuryId: "tr-2",
      reason: "نقل لخزينة أخرى",
    });

    expect(tx.treasury.update).toHaveBeenCalledWith({ where: { id: "tr-1" }, data: { currentBalance: 200 } });
    expect(tx.treasury.update).toHaveBeenCalledWith({ where: { id: "tr-2" }, data: { currentBalance: 1300 } });
  });

  it("blocks edit when reason is missing, when advance is settled, or when period is locked", async () => {
    tx.treasuryTransaction.findUnique
      .mockResolvedValueOnce({
        id: "tx-3",
        companyId: "c1",
        treasuryId: "tr-1",
        status: "POSTED",
        isDeleted: false,
        reversedTransactionId: null,
      })
      .mockResolvedValueOnce(null);

    await expect(
      editTreasuryTransaction(tx as never, "tx-3", "user-1", { amount: 100 }),
    ).rejects.toMatchObject({ code: "EDIT_REASON_REQUIRED" });

    tx.treasuryTransaction.findUnique
      .mockResolvedValueOnce({
        id: "tx-4",
        companyId: "c1",
        treasuryId: "tr-1",
        advanceId: "adv-1",
        status: "POSTED",
        isDeleted: false,
        reversedTransactionId: null,
      })
      .mockResolvedValueOnce(null);
    tx.employeeAdvance.findUnique.mockResolvedValue({ id: "adv-1", payrollItemId: "pi-1", status: "COMPLETED" });

    await expect(
      editTreasuryTransaction(tx as never, "tx-4", "user-1", { amount: 100, reason: "test" }),
    ).rejects.toMatchObject({ code: "ADVANCE_SETTLED" });

    tx.treasuryTransaction.findUnique
      .mockResolvedValueOnce({
        id: "tx-5",
        companyId: "c1",
        treasuryId: "tr-1",
        transactionDate: new Date("2026-05-10"),
        status: "POSTED",
        isDeleted: false,
        reversedTransactionId: null,
      })
      .mockResolvedValueOnce(null);
    tx.payrollPeriod.findFirst.mockResolvedValue({ id: "per-locked" });

    await expect(
      editTreasuryTransaction(tx as never, "tx-5", "user-1", { amount: 100, reason: "test" }),
    ).rejects.toMatchObject({ code: "PERIOD_LOCKED" });
  });

  it("soft deletes a voucher, undoes linked customer payment & restores balance with audit", async () => {
    tx.treasuryTransaction.findUnique
      .mockResolvedValueOnce({
        id: "tx-del",
        companyId: "c1",
        treasuryId: "tr-1",
        voucherType: "RECEIPT",
        direction: "IN",
        partyType: "CUSTOMER",
        customerId: "cust-1",
        customerPaymentId: "cp-1",
        amount: 400,
        transactionDate: new Date("2026-05-02"),
        description: "تحصيل",
        status: "POSTED",
        isDeleted: false,
        reversedTransactionId: null,
      })
      .mockResolvedValueOnce(null);

    tx.treasury.findUnique.mockResolvedValue({ id: "tr-1", currentBalance: 1400 });
    tx.treasuryTransaction.update.mockImplementation(async ({ data }) => ({ id: "tx-del", ...data }));

    const deleted = await softDeleteTreasuryTransaction(tx as never, "tx-del", "user-1", "إدخال مكرر");

    expect(tx.customerPayment.deleteMany).toHaveBeenCalledWith({ where: { id: "cp-1" } });
    expect(tx.customer.update).toHaveBeenCalledWith({
      where: { id: "cust-1" },
      data: { remainingDebt: { increment: 400 } },
    });
    expect(tx.treasury.update).toHaveBeenCalledWith({
      where: { id: "tr-1" },
      data: { currentBalance: 1000 },
    });
    expect(tx.treasuryTransactionAudit.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: "DELETE", reason: "إدخال مكرر" }),
      }),
    );
    expect((deleted as { isDeleted: boolean }).isDeleted).toBe(true);
  });

  it("throws TreasuryError when deleting without reason", async () => {
    tx.treasuryTransaction.findUnique
      .mockResolvedValueOnce({
        id: "tx-del-2",
        companyId: "c1",
        treasuryId: "tr-1",
        status: "POSTED",
        isDeleted: false,
        reversedTransactionId: null,
      })
      .mockResolvedValueOnce(null);

    await expect(softDeleteTreasuryTransaction(tx as never, "tx-del-2", "user-1", "")).rejects.toBeInstanceOf(
      TreasuryError,
    );
  });
});
