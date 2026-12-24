import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  TreasuryError,
  editTreasuryTransaction,
  reverseTreasuryTransaction,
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
      findMany: vi.fn().mockResolvedValue([]),
      update: vi.fn(),
    },
    treasuryTransactionAudit: {
      create: vi.fn().mockResolvedValue({}),
      // The idempotency guard asks whether this request id was already applied.
      findFirst: vi.fn().mockResolvedValue(null),
    },
    expense: { deleteMany: vi.fn(), update: vi.fn(), create: vi.fn() },
    expenseCategory: { findUnique: vi.fn() },
    supplierPayment: { deleteMany: vi.fn(), update: vi.fn(), create: vi.fn() },
    customerPayment: { deleteMany: vi.fn(), update: vi.fn(), create: vi.fn(), findFirst: vi.fn() },
    customer: { update: vi.fn(), findUnique: vi.fn() },
    customerLedger: { upsert: vi.fn() },
    employeeAdvance: { findUnique: vi.fn(), update: vi.fn() },
    employeeAdvanceSchedule: { deleteMany: vi.fn() },
    employeeLoan: { update: vi.fn() },
    loanInstallment: { count: vi.fn().mockResolvedValue(0) },
    contract: { update: vi.fn(), findUnique: vi.fn() },
    payrollPeriod: { findFirst: vi.fn().mockResolvedValue(null) },
    journalEntry: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      create: vi.fn().mockResolvedValue({ id: "je-1" }),
      findFirst: vi.fn().mockResolvedValue(null),
    },
    auditLog: { create: vi.fn().mockResolvedValue({}) },
    // The voucher's ledger entry is now rebuilt on every financial edit, so the
    // fake has to answer the chart lookups the journal needs.
    account: {
      findFirst: vi.fn(async () => ({ id: "acc-1" })),
      create: vi.fn(async () => ({ id: "acc-created" })),
    },
    accountingRoleMap: { findUnique: vi.fn().mockResolvedValue(null) },
    journalEntryItem: { create: vi.fn() },
    company: { findUnique: vi.fn().mockResolvedValue({ id: "c1" }) },
  };
  return tx;
}

describe("Task 2: Treasury voucher edit & soft delete", () => {
  it("ignores a repeated edit that carries the same client request id", async () => {
    // A slow edit that times out on the client but lands on the server must be
    // safe to retry: the second request carries the same id and changes nothing.
    tx.treasuryTransactionAudit.findFirst.mockResolvedValue({ id: "audit-1" });
    tx.treasuryTransaction.findUnique.mockResolvedValue({
      id: "tx-1",
      companyId: "c1",
      amount: 1200,
      description: "already edited",
    });

    const result = await editTreasuryTransaction(tx as never, "tx-1", "u1", {
      amount: 1200,
      description: "already edited",
      reason: "تصحيح",
      clientRequestId: "req-1",
    });

    expect(tx.treasuryTransactionAudit.findFirst).toHaveBeenCalledWith({
      where: { transactionId: "tx-1", clientRequestId: "req-1" },
      select: { id: true },
    });
    expect(result).toMatchObject({ id: "tx-1", amount: 1200 });
    // Nothing was written: no update, no audit row, no balance change.
    expect(tx.treasuryTransaction.update).not.toHaveBeenCalled();
    expect(tx.treasuryTransactionAudit.create).not.toHaveBeenCalled();
    expect(tx.treasury.update).not.toHaveBeenCalled();
  });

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
    const txDel = {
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
    };
    tx.treasuryTransaction.findUnique.mockImplementation(async ({ where }: { where: { id?: string; reversedTransactionId?: string } }) => {
      if (where.id === "tx-del") return txDel;
      return null;
    });

    tx.treasury.findUnique.mockResolvedValue({ id: "tr-1", currentBalance: 1400 });
    tx.treasuryTransaction.update.mockImplementation(async ({ data }) => ({ id: "tx-del", ...data }));

    tx.customerPayment.findFirst.mockResolvedValue({ paymentDate: new Date("2026-04-30") });

    const deleted = await softDeleteTreasuryTransaction(tx as never, "tx-del", "user-1", "إدخال مكرر");

    expect(tx.customerPayment.deleteMany).toHaveBeenCalledWith({ where: { id: "cp-1" } });
    expect(tx.customerPayment.findFirst).toHaveBeenCalledWith({
      where: { customerId: "cust-1" }, orderBy: { paymentDate: "desc" }, select: { paymentDate: true },
    });
    expect(tx.customer.update).toHaveBeenCalledWith({
      where: { id: "cust-1" },
      data: { remainingDebt: { increment: 400 }, lastPaymentDate: new Date("2026-04-30") },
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

  it("T2 (BUG-02): reverses all legs of a transferGroupId atomically so both treasuries return to start", async () => {
    const legOut = {
      id: "trf-out",
      companyId: "c1",
      treasuryId: "tr-A",
      voucherNumber: "TRF-2026-0001",
      voucherType: "TRANSFER",
      direction: "OUT",
      partyType: "OTHER",
      amount: 40,
      status: "POSTED",
      isDeleted: false,
      reversedTransactionId: null,
      transferGroupId: "grp-1",
    };
    const legIn = {
      id: "trf-in",
      companyId: "c1",
      treasuryId: "tr-B",
      voucherNumber: "TRF-2026-0002",
      voucherType: "TRANSFER",
      direction: "IN",
      partyType: "OTHER",
      amount: 40,
      status: "POSTED",
      isDeleted: false,
      reversedTransactionId: null,
      transferGroupId: "grp-1",
    };
    const balances: Record<string, number> = { "tr-A": 60, "tr-B": 40 };
    (tx.treasuryTransaction as unknown as { findMany: ReturnType<typeof vi.fn> }).findMany = vi
      .fn()
      .mockResolvedValue([legOut, legIn]);
    tx.treasuryTransaction.findUnique.mockImplementation(async ({ where }: { where: { id?: string; reversedTransactionId?: string } }) => {
      if (where.id === "trf-out") return legOut;
      if (where.id === "trf-in") return legIn;
      if (where.reversedTransactionId) return null;
      return null;
    });
    tx.treasuryTransaction.findFirst.mockResolvedValue(null);
    tx.treasury.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => ({
      id: where.id,
      companyId: "c1",
      isActive: true,
      allowNegative: true,
      currentBalance: balances[where.id],
    }));
    tx.treasury.update.mockImplementation(async ({ where, data }: { where: { id: string }; data: { currentBalance: number | { increment: number } } }) => {
      const next = typeof data.currentBalance === "number"
        ? data.currentBalance
        : balances[where.id] + Number(data.currentBalance.increment || 0);
      balances[where.id] = next;
      return { id: where.id, currentBalance: next };
    });
    tx.treasuryTransaction.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
      id: `rev-${String(data.reversedTransactionId)}`,
      ...data,
    }));

    const rev = await reverseTreasuryTransaction(tx as never, "trf-out", "user-1", "عكس تحويل");
    expect(balances["tr-A"]).toBe(100);
    expect(balances["tr-B"]).toBe(0);
    expect((rev as { reversedTransactionId: string }).reversedTransactionId).toBe("trf-out");
  });

  it("T2 (BUG-02): soft deletes all legs of a transferGroupId atomically and blocks editing transfer leg", async () => {
    const legOut = {
      id: "trf-out",
      companyId: "c1",
      treasuryId: "tr-A",
      voucherNumber: "TRF-2026-0001",
      voucherType: "TRANSFER",
      direction: "OUT",
      partyType: "OTHER",
      amount: 40,
      status: "POSTED",
      isDeleted: false,
      reversedTransactionId: null,
      transferGroupId: "grp-1",
    };
    const legIn = {
      id: "trf-in",
      companyId: "c1",
      treasuryId: "tr-B",
      voucherNumber: "TRF-2026-0002",
      voucherType: "TRANSFER",
      direction: "IN",
      partyType: "OTHER",
      amount: 40,
      status: "POSTED",
      isDeleted: false,
      reversedTransactionId: null,
      transferGroupId: "grp-1",
    };
    const balances: Record<string, number> = { "tr-A": 60, "tr-B": 40 };
    (tx.treasuryTransaction as unknown as { findMany: ReturnType<typeof vi.fn> }).findMany = vi
      .fn()
      .mockResolvedValue([legOut, legIn]);
    tx.treasuryTransaction.findUnique.mockImplementation(async ({ where }: { where: { id?: string; reversedTransactionId?: string } }) => {
      if (where.id === "trf-out") return legOut;
      if (where.id === "trf-in") return legIn;
      return null;
    });
    tx.treasury.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => ({
      id: where.id,
      currentBalance: balances[where.id],
    }));
    tx.treasury.update.mockImplementation(async ({ where, data }: { where: { id: string }; data: { currentBalance: number | { increment: number } } }) => {
      const next = typeof data.currentBalance === "number"
        ? data.currentBalance
        : balances[where.id] + Number(data.currentBalance.increment || 0);
      balances[where.id] = next;
      return { id: where.id, currentBalance: next };
    });
    tx.treasuryTransaction.update.mockImplementation(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => ({
      id: where.id,
      ...data,
    }));

    await expect(
      editTreasuryTransaction(tx as never, "trf-out", "user-1", { amount: 50, reason: "test" }),
    ).rejects.toMatchObject({ code: "EDIT_TRANSFER_BLOCKED" });

    await softDeleteTreasuryTransaction(tx as never, "trf-out", "user-1", "حذف تحويل خاطئ");
    expect(balances["tr-A"]).toBe(100);
    expect(balances["tr-B"]).toBe(0);
    expect(tx.treasuryTransaction.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "trf-out" }, data: expect.objectContaining({ isDeleted: true }) }),
    );
    expect(tx.treasuryTransaction.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "trf-in" }, data: expect.objectContaining({ isDeleted: true }) }),
    );
  });
});

describe("a delete that would push the treasury below zero is refused", () => {
  it("refuses deleting a receipt the box cannot cover, and names the balance", async () => {
    const tx = createMockTx();
    const receipt = {
      id: "rcv-8",
      companyId: "c1",
      treasuryId: "tr-1",
      voucherNumber: "RCV-2026-0008",
      voucherType: "RECEIPT",
      direction: "IN",
      amount: 500,
      status: "POSTED",
      isDeleted: false,
      reversedTransactionId: null,
      description: "تحصيل",
      partyType: "CUSTOMER",
      customerId: null,
    };
    tx.treasuryTransaction.findUnique.mockImplementation(async ({ where }: { where: { id?: string; reversedTransactionId?: string } }) =>
      where.id === "rcv-8" ? receipt : null,
    );
    tx.treasuryTransaction.findFirst.mockResolvedValue(null);
    // The box holds 100; taking the 500 receipt out would leave -400.
    tx.treasury.findUnique.mockResolvedValue({ id: "tr-1", currentBalance: 100 });

    await expect(
      softDeleteTreasuryTransaction(tx as never, "rcv-8", "user-1", "حذف سند تحصيل"),
    ).rejects.toMatchObject({ code: "TREASURY_BALANCE_NEGATIVE" });
    expect(tx.treasury.update).not.toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ currentBalance: expect.any(Number) }) }),
    );
  });
});

describe("a payroll payout voucher is never deleted from under its sheet", () => {
  it("refuses, and says to cancel the sheet or reverse the voucher instead", async () => {
    const tx = createMockTx();
    const payout = {
      id: "pay-17",
      companyId: "c1",
      treasuryId: "tr-1",
      voucherNumber: "PAY-2026-0017",
      voucherType: "PAYMENT",
      direction: "OUT",
      amount: 8000,
      status: "POSTED",
      isDeleted: false,
      reversedTransactionId: null,
      payrollRunId: "run-1",
    };
    tx.treasuryTransaction.findUnique.mockImplementation(async ({ where }: { where: { id?: string } }) =>
      where.id === "pay-17" ? payout : null,
    );
    tx.treasury.findUnique.mockResolvedValue({ id: "tr-1", currentBalance: 20000 });

    await expect(
      softDeleteTreasuryTransaction(tx as never, "pay-17", "user-1", "حذف السند"),
    ).rejects.toMatchObject({ code: "PAYROLL_PAYOUT_VOUCHER" });
    // Nothing moved: the voucher and the sheet stay as they were.
    expect(tx.treasury.update).not.toHaveBeenCalled();
    expect(tx.treasuryTransaction.update).not.toHaveBeenCalled();
  });
});
