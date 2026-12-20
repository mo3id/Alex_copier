import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A transfer between two treasuries is two posted legs. Reversing it has to
 * post a counter leg on each treasury, so both balances come back. This runs the
 * REAL reversal from src/lib/treasury.ts against a fake Prisma that keeps the
 * two treasuries and their rows in memory — the numbers below are the ones the
 * live round could not get to move.
 */

type Row = Record<string, any>;

const mocks = vi.hoisted(() => {
  const db: Record<string, any> = {
    treasury: { findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn() },
    treasuryTransaction: { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn() },
    treasuryTransactionAudit: { create: vi.fn() },
    journalEntry: { findMany: vi.fn(async () => []), count: vi.fn(async () => 0), deleteMany: vi.fn(async () => ({ count: 0 })) },
    auditLog: { create: vi.fn(async () => ({})) },
    documentSequence: { upsert: vi.fn(), findUnique: vi.fn(), create: vi.fn() },
    payrollPeriod: { findFirst: vi.fn(async () => null) },
    $executeRaw: vi.fn(async () => 1),
    $queryRaw: vi.fn(async () => []),
  };
  return { db };
});

const db = mocks.db;

vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));

import { reverseTreasuryTransaction } from "@/lib/treasury";

const treasuries: Record<string, Row> = {
  "t-company": { id: "t-company", companyId: "c1", openingBalance: 0, currentBalance: -24_895, allowNegative: true, isActive: true },
  "t-main": { id: "t-main", companyId: "c1", openingBalance: 0, currentBalance: 5, allowNegative: true, isActive: true },
};

const legs: Row[] = [
  {
    id: "leg-out", treasuryId: "t-company", companyId: "c1", amount: 5, direction: "OUT", status: "POSTED",
    voucherType: "TRANSFER", voucherNumber: "TRF-2026-0005", partyType: "OTHER", transferGroupId: "g1",
    isDeleted: false, reversedTransactionId: null, transactionDate: new Date("2026-12-16T10:00:00Z"),
    createdAt: new Date("2026-12-16T10:00:00Z"), balanceAfter: -24_895, description: "تحويل",
  },
  {
    id: "leg-in", treasuryId: "t-main", companyId: "c1", amount: 5, direction: "IN", status: "POSTED",
    voucherType: "TRANSFER", voucherNumber: "TRF-2026-0006", partyType: "OTHER", transferGroupId: "g1",
    isDeleted: false, reversedTransactionId: null, transactionDate: new Date("2026-12-16T10:00:00Z"),
    createdAt: new Date("2026-12-16T10:00:00Z"), balanceAfter: 5, description: "تحويل",
  },
];

describe("reversing a transfer between two treasuries", () => {
  let voucherSeq = 0;

  beforeEach(() => {
    vi.clearAllMocks();
    voucherSeq = 0;
    for (const [id, row] of Object.entries(treasuries)) treasuries[id] = { ...row };

    db.treasury.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => treasuries[where.id] ?? null);
    db.treasury.findMany.mockImplementation(async ({ where }: { where?: { id?: { in?: string[] } } }) => {
      const ids = where?.id?.in ?? Object.keys(treasuries);
      return ids.map((id) => treasuries[id]).filter(Boolean);
    });
    db.treasury.update.mockImplementation(async ({ where, data }: { where: { id: string }; data: any }) => {
      const row = treasuries[where.id];
      if (data?.currentBalance?.increment !== undefined) row.currentBalance += data.currentBalance.increment;
      return { ...row };
    });

    db.treasuryTransaction.findUnique.mockImplementation(async ({ where }: { where: any }) => {
      if (where.id) return legs.find((l) => l.id === where.id) ?? null;
      // The "has this already been reversed?" lookup.
      if (where.reversedTransactionId) return null;
      return null;
    });
    db.treasuryTransaction.findFirst.mockResolvedValue(null);
    db.treasuryTransaction.findMany.mockImplementation(async ({ where }: { where: any }) => {
      if (where.transferGroupId) return legs.filter((l) => l.transferGroupId === where.transferGroupId);
      if (where.treasuryId) return legs.filter((l) => l.treasuryId === where.treasuryId && !l.reversedTransactionId);
      return [];
    });
    db.treasuryTransaction.create.mockImplementation(async ({ data }: { data: Row }) => {
      const row = { id: `rev-${++voucherSeq}`, createdAt: new Date(), ...data };
      legs.push(row);
      return row;
    });
    db.treasuryTransaction.update.mockResolvedValue({});
    db.treasuryTransactionAudit.create.mockResolvedValue({});
    db.documentSequence.upsert.mockImplementation(async () => ({ lastNumber: ++voucherSeq }));
    db.documentSequence.findUnique.mockResolvedValue(null);
  });

  it("posts a counter leg on each treasury so both balances come back", async () => {
    await reverseTreasuryTransaction(db as never, "leg-out", "u1", "رجوع تحويل الفحص");

    // The company treasury had 5 taken out, so the reversal puts 5 back.
    expect(db.treasury.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "t-company" }, data: { currentBalance: { increment: 5 } } }),
    );
    // The main treasury had 5 put in, so the reversal takes it back out.
    expect(db.treasury.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "t-main" }, data: { currentBalance: { increment: -5 } } }),
    );

    expect(treasuries["t-company"].currentBalance).toBe(-24_890);
    expect(treasuries["t-main"].currentBalance).toBe(0);
  });

  it("marks both counter legs as reversals of their own leg", async () => {
    await reverseTreasuryTransaction(db as never, "leg-out", "u1", "سبب");

    const created = db.treasuryTransaction.create.mock.calls.map((call: any[]) => call[0].data);
    const reversedIds = created.map((row: Row) => row.reversedTransactionId).sort();
    expect(reversedIds).toEqual(["leg-in", "leg-out"]);
  });
});
