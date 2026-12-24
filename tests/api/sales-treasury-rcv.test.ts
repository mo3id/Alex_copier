import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  postSaleReceiptToTreasury,
  reverseSaleTreasuryReceipts,
  postSaleReturnRefundToTreasury,
} from "@/lib/sales-treasury";

describe("T1 (QA-01): Paid/cash sale posts RCV to treasury and reverses on edit/delete/return", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("posts an RCV voucher of 300 raising the company treasury by 300", async () => {
    let balance = 1000;
    const tx = {
      treasury: {
        findFirst: vi.fn().mockResolvedValue({ id: "tr-1" }),
        findUnique: vi.fn().mockResolvedValue({
          id: "tr-1",
          companyId: "c1",
          isActive: true,
          allowNegative: true,
          currentBalance: balance,
        }),
        update: vi.fn().mockImplementation(async ({ data }: { data: { currentBalance: { increment: number } } }) => {
          balance += Number(data.currentBalance.increment || 0);
          return { currentBalance: balance };
        }),
      },
      treasuryTransaction: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
          id: "rcv-1",
          ...data,
        })),
      },
      journalEntry: {
        count: vi.fn().mockResolvedValue(0),
        findMany: vi.fn().mockResolvedValue([]),
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
        create: vi.fn().mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: "je-rev-1", ...data })),
      },
      // A cash invoice books its cash inside the invoice entry, so reversing
      // its collection posts the mirror entry itself.
      account: { findFirst: vi.fn().mockResolvedValue({ id: "acc-1001" }) },
      auditLog: { create: vi.fn().mockResolvedValue({ id: "audit-1" }) },
    };

    const created = await postSaleReceiptToTreasury(tx as never, {
      companyId: "c1",
      customerId: "cust-1",
      orderId: "cmx7qg45abcdefgh",
      amount: 300,
      transactionDate: new Date("2026-12-03"),
      actorId: "u1",
    });

    expect(balance).toBe(1300);
    expect((created as { voucherType: string; direction: string; amount: number }).voucherType).toBe("RECEIPT");
    expect((created as { direction: string }).direction).toBe("IN");
    expect((created as { amount: number }).amount).toBe(300);
    expect((created as { description: string }).description).toContain("SO-ABCDEFGH");
    // The statement's party column reads from here: a receipt without the
    // customer shows «—» in كشف الخزينة.
    expect((created as { customerId: string | null }).customerId).toBe("cust-1");
  });

  it("reverses linked RCV on sale edit/delete and posts refund PAYMENT on cash sale return", async () => {
    let balance = 1300;
    const originalRcv = {
      id: "rcv-1",
      companyId: "c1",
      treasuryId: "tr-1",
      voucherNumber: "RCV-2026-0001",
      voucherType: "RECEIPT",
      direction: "IN",
      partyType: "CUSTOMER",
      customerId: "cust-1",
      amount: 300,
      status: "POSTED",
      isDeleted: false,
      reversedTransactionId: null,
      transferGroupId: null,
    };
    const tx = {
      treasury: {
        findFirst: vi.fn().mockResolvedValue({ id: "tr-1" }),
        findUnique: vi.fn().mockImplementation(async () => ({
          id: "tr-1",
          companyId: "c1",
          isActive: true,
          allowNegative: true,
          openingBalance: 1000,
          currentBalance: balance,
        })),
        update: vi.fn().mockImplementation(async ({ data }: { data: { currentBalance: { increment: number } } }) => {
          balance += Number(data.currentBalance.increment || 0);
          return { currentBalance: balance };
        }),
      },
      treasuryTransaction: {
        findMany: vi.fn()
          .mockResolvedValueOnce([{ id: "rcv-1" }])
          .mockResolvedValueOnce([]),
        findUnique: vi.fn().mockResolvedValueOnce(null),
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
          id: "pay-1",
          ...data,
        })),
      },
      journalEntry: {
        count: vi.fn().mockResolvedValue(0),
        findMany: vi.fn().mockResolvedValue([]),
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
        create: vi.fn().mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: "je-rev-1", ...data })),
      },
      // A cash invoice books its cash inside the invoice entry, so reversing
      // its collection posts the mirror entry itself.
      account: { findFirst: vi.fn().mockResolvedValue({ id: "acc-1001" }) },
      auditLog: { create: vi.fn().mockResolvedValue({ id: "audit-1" }) },
    };
    // Reverse path fetches original first
    tx.treasuryTransaction.findUnique.mockReset();
    tx.treasuryTransaction.findUnique
      .mockResolvedValueOnce(originalRcv)
      .mockResolvedValueOnce(null);

    await reverseSaleTreasuryReceipts(tx as never, {
      companyId: "c1",
      customerId: "cust-1",
      orderId: "so-1",
      actorId: "u1",
      reason: "حذف فاتورة مبيعات",
    });
    expect(tx.treasuryTransaction.findMany.mock.calls[0][0].where).toMatchObject({
      OR: [
        { description: { contains: "SO-SO-1" } },
        { description: { contains: "[so-1]" } },
      ],
    });
    expect(balance).toBe(1000);

    // Return refund on a 300 cash sale
    await postSaleReturnRefundToTreasury(tx as never, {
      companyId: "c1",
      customerId: "cust-1",
      orderId: "so-1",
      returnId: "ret-1",
      amount: 300,
      actorId: "u1",
    });
    expect(balance).toBe(700);
  });
});

describe("QA defect 13: the sale receipt names the invoice number, not the cuid", () => {
  it("uses the sequential invoice number in the voucher description", async () => {
    let balance = 0;
    const tx = {
      treasury: {
        findFirst: vi.fn().mockResolvedValue({ id: "tr-1" }),
        findUnique: vi.fn().mockResolvedValue({
          id: "tr-1",
          companyId: "c1",
          isActive: true,
          allowNegative: true,
          currentBalance: 0,
        }),
        update: vi.fn().mockImplementation(async ({ data }: { data: { currentBalance: { increment: number } } }) => {
          balance += Number(data.currentBalance.increment || 0);
          return { currentBalance: balance };
        }),
      },
      treasuryTransaction: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
          id: "rcv-9",
          ...data,
        })),
      },
      journalEntry: {
        count: vi.fn().mockResolvedValue(0),
        findMany: vi.fn().mockResolvedValue([]),
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
        create: vi.fn().mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: "je-rev-1", ...data })),
      },
      // A cash invoice books its cash inside the invoice entry, so reversing
      // its collection posts the mirror entry itself.
      account: { findFirst: vi.fn().mockResolvedValue({ id: "acc-1001" }) },
      auditLog: { create: vi.fn().mockResolvedValue({ id: "audit-1" }) },
    };

    const created = await postSaleReceiptToTreasury(tx as never, {
      companyId: "c1",
      customerId: "cust-1",
      orderId: "cmx7qg45abcdefgh",
      invoiceNumber: "SO-2026-000001",
      amount: 150,
      transactionDate: new Date("2026-12-20"),
      actorId: "u1",
    });

    expect((created as { description: string }).description).toContain("SO-2026-000001");
    expect((created as { description: string }).description).not.toContain("SO-ABCDEFGH");
  });
});
