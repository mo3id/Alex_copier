import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A transfer is two legs. Either leg may have been reversed, and the delete has
 * to take the whole thing — both legs and any reversal — or the books are left
 * with a half transfer nobody can match. This runs the real
 * softDeleteTreasuryTransaction against a fake Prisma that keeps the rows in
 * memory.
 */

type Row = Record<string, any>;

const mocks = vi.hoisted(() => {
  const db: Record<string, any> = {
    treasury: { findUnique: vi.fn(), update: vi.fn() },
    treasuryTransaction: { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), update: vi.fn() },
    treasuryTransactionAudit: { create: vi.fn() },
    journalEntry: { findMany: vi.fn(async () => []), count: vi.fn(async () => 0), deleteMany: vi.fn(async () => ({ count: 0 })) },
    auditLog: { create: vi.fn(async () => ({})) },
    $executeRaw: vi.fn(async () => 1),
    $queryRaw: vi.fn(async () => []),
  };
  return { db };
});

const db = mocks.db;
vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));

import { softDeleteTreasuryTransaction } from "@/lib/treasury";

const treasuryRow = { id: "t1", companyId: "c1", openingBalance: 0, currentBalance: 0, allowNegative: true, isActive: true };

const base = {
  companyId: "c1",
  status: "POSTED",
  isDeleted: false,
  voucherType: "TRANSFER",
  partyType: "OTHER",
  transactionDate: new Date("2026-12-16T10:00:00Z"),
  createdAt: new Date("2026-12-16T10:00:00Z"),
  description: "تحويل",
};

describe("deleting a transfer that was reversed", () => {
  let rows: Row[];

  beforeEach(() => {
    vi.clearAllMocks();
    rows = [
      { ...base, id: "leg-out", treasuryId: "t1", amount: 5, direction: "OUT", voucherNumber: "TRF-1", transferGroupId: "g1", reversedTransactionId: null },
      { ...base, id: "leg-in", treasuryId: "t1", amount: 5, direction: "IN", voucherNumber: "TRF-2", transferGroupId: "g1", reversedTransactionId: null },
      // Only the incoming leg was reversed.
      { ...base, id: "rev-in", treasuryId: "t1", amount: 5, direction: "OUT", voucherNumber: "TRF-3", transferGroupId: null, reversedTransactionId: "leg-in" },
    ];

    db.treasury.findUnique.mockImplementation(async () => ({ ...treasuryRow }));
    db.treasury.update.mockImplementation(async () => ({ ...treasuryRow }));
    db.treasuryTransaction.findUnique.mockImplementation(async ({ where }: { where: Row }) => {
      if (where.id) return rows.find((row) => row.id === where.id) ?? null;
      return null;
    });
    db.treasuryTransaction.findFirst.mockImplementation(async ({ where }: { where: Row }) =>
      rows.find((row) => where.reversedTransactionId && row.reversedTransactionId === where.reversedTransactionId && !row.isDeleted) ?? null,
    );
    db.treasuryTransaction.findMany.mockImplementation(async ({ where }: { where: Row }) => {
      if (where.transferGroupId) return rows.filter((row) => row.transferGroupId === where.transferGroupId && !row.isDeleted);
      if (where.treasuryId) return rows.filter((row) => row.treasuryId === where.treasuryId && row.status === "POSTED" && !row.isDeleted);
      return rows.filter((row) => !row.isDeleted);
    });
    db.treasuryTransaction.update.mockImplementation(async ({ where, data }: { where: Row; data: Row }) => {
      const row = rows.find((candidate) => candidate.id === where.id)!;
      Object.assign(row, data);
      return row;
    });
    db.treasuryTransactionAudit.create.mockResolvedValue({});
  });

  it("removes both legs and the reversal, leaving nothing orphaned", async () => {
    await softDeleteTreasuryTransaction(db as never, "leg-out", "u1", "حذف تحويل تجريبي");

    const alive = rows.filter((row) => !row.isDeleted).map((row) => row.id);
    expect(alive).toEqual([]);
  });

  it("writes an audit row for every voucher it removes", async () => {
    await softDeleteTreasuryTransaction(db as never, "leg-out", "u1", "حذف تحويل تجريبي");

    const audited = db.treasuryTransactionAudit.create.mock.calls.map((call: any[]) => call[0].data.transactionId).sort();
    expect(audited).toEqual(["leg-in", "leg-out", "rev-in"]);
  });

  it("works when the leg that carries the reversal is the one that was clicked", async () => {
    await softDeleteTreasuryTransaction(db as never, "leg-in", "u1", "حذف تحويل تجريبي");

    expect(rows.filter((row) => !row.isDeleted)).toHaveLength(0);
  });

  it("refuses a delete with no reason", async () => {
    await expect(softDeleteTreasuryTransaction(db as never, "leg-out", "u1", "  ")).rejects.toMatchObject({
      code: "DELETE_REASON_REQUIRED",
    });
    expect(rows.every((row) => !row.isDeleted)).toBe(true);
  });
});
