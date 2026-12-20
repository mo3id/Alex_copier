import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A reversal whose original voucher was already deleted used to be impossible
 * to remove: the pair path found the deleted original and refused with «لا
 * يمكن حذف حركة محذوفة», so the row sat in the ledger forever. It now goes on
 * its own, and its own effect is taken back out of the treasury balance.
 */

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { softDeleteTreasuryTransaction } from "@/lib/treasury";

const reversal = {
  id: "rev1",
  voucherNumber: "PAY-2026-0089",
  companyId: "c1",
  treasuryId: "t1",
  direction: "OUT" as const,
  voucherType: "PAYMENT" as const,
  status: "POSTED",
  amount: 10,
  description: "عكس إذن RCV-2026-0084",
  reversedTransactionId: "orig1",
  isDeleted: false,
  transferGroupId: null,
};

const deletedOriginal = {
  id: "orig1",
  voucherNumber: "RCV-2026-0084",
  isDeleted: true,
  status: "CANCELLED",
};

function makeTx(overrides: Record<string, unknown> = {}) {
  const treasuryUpdate = vi.fn().mockResolvedValue({});
  const txUpdate = vi.fn().mockImplementation(async (args: { data: Record<string, unknown> }) => ({
    ...reversal,
    ...args.data,
  }));
  const auditCreate = vi.fn().mockResolvedValue({});
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    treasuryTransaction: {
      findUnique: vi.fn().mockImplementation(async (args: { where: { id: string } }) => {
        if (args.where.id === "rev1") return { ...reversal };
        if (args.where.id === "orig1") return { ...deletedOriginal };
        return null;
      }),
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      update: txUpdate,
    },
    treasury: {
      findUnique: vi.fn().mockResolvedValue({ id: "t1", currentBalance: -71000, openingBalance: 0 }),
      update: treasuryUpdate,
    },
    treasuryTransactionAudit: { create: auditCreate },
    journalEntry: {
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    auditLog: { create: vi.fn().mockResolvedValue({}) },
    ...overrides,
  };
  return { tx, treasuryUpdate, txUpdate, auditCreate };
}

describe("softDeleteTreasuryTransaction on an orphan reversal", () => {
  beforeEach(() => vi.clearAllMocks());

  it("deletes the reversal alone and takes its effect out of the balance", async () => {
    const { tx, treasuryUpdate, txUpdate, auditCreate } = makeTx();

    await softDeleteTreasuryTransaction(tx as never, "rev1", "u1", "تنظيف سجل اختبار");

    expect(txUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "rev1" },
        data: expect.objectContaining({ isDeleted: true, status: "CANCELLED" }),
      }),
    );
    // The reversal is an OUT of 10 that was still counted, so removing it adds
    // 10 back to the treasury.
    expect(treasuryUpdate).toHaveBeenCalledWith({
      where: { id: "t1" },
      data: { currentBalance: -70990 },
    });
    expect(auditCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          transactionId: "rev1",
          oldValues: expect.objectContaining({ deletedAs: "ORPHAN_REVERSAL" }),
        }),
      }),
    );
  });

  it("takes the whole pair when the original is still there, and moves no balance", async () => {
    const { tx, txUpdate, treasuryUpdate } = makeTx();
    tx.treasuryTransaction.findUnique = vi.fn().mockImplementation(async (args: { where: { id: string } }) => {
      if (args.where.id === "rev1") return { ...reversal };
      if (args.where.id === "orig1")
        return {
          ...deletedOriginal,
          isDeleted: false,
          status: "POSTED",
          direction: "IN",
          amount: 10,
          treasuryId: "t1",
          companyId: "c1",
          description: "تيست ٢ - زوج عكسي",
        };
      return null;
    });

    await softDeleteTreasuryTransaction(tx as never, "rev1", "u1", "سبب");

    expect(txUpdate).toHaveBeenCalledTimes(2);
    // The two rows cancel out, so the stored balance must not be touched.
    expect(treasuryUpdate).not.toHaveBeenCalled();
  });
});
