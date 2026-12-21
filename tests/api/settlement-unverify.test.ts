import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * This test runs the REAL treasury reversal (src/lib/treasury.ts), not a mock of
 * it. The first version mocked softDeleteTreasuryTransaction, which is exactly
 * why the button shipped broken for settlements that had a treasury voucher:
 * the mocked call always "worked". Here the only fake is Prisma itself, and the
 * in-memory rows below are enough for the real code to walk a voucher, its
 * treasury and its audit row.
 */

type Row = Record<string, any>;

const mocks = vi.hoisted(() => {
  const db: Record<string, any> = {
    settlement: { findUnique: vi.fn(), update: vi.fn() },
    treasury: { findUnique: vi.fn(), update: vi.fn() },
    treasuryTransaction: { findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), update: vi.fn() },
    treasuryTransactionAudit: { create: vi.fn() },
    payrollPeriod: { findFirst: vi.fn(async () => null) },
    customer: { update: vi.fn() },
    customerLedger: { upsert: vi.fn() },
    journalEntry: { findMany: vi.fn(async () => []), count: vi.fn(async () => 0), create: vi.fn(async () => ({ id: "je-reversal" })), deleteMany: vi.fn(async () => ({ count: 0 })) },
    auditLog: { create: vi.fn(async () => ({ id: "audit-1" })) },
    $queryRaw: vi.fn(async () => []),
    $transaction: vi.fn(),
  };
  return { db, actor: vi.fn() };
});

const db = mocks.db;
const actor = mocks.actor;

vi.mock("@/lib/auth-helpers", () => ({
  requirePageAccess: mocks.actor,
  requireAction: mocks.actor,
  requireAuth: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
vi.mock("@/lib/notifications", () => ({ notifySettlementVerified: vi.fn() }));

import { PUT } from "@/app/api/settlements/[id]/route";

const settlement: Row = {
  id: "s1",
  status: "VERIFIED",
  companyId: "c1",
  amount: 10,
  direction: "ADDITION",
  settlementNumber: "STL-2026-000002",
  reason: "x",
  customerId: null,
  treasuryId: "t1",
};

// One posted receipt of 10 that the settlement put in the treasury.
const voucher: Row = {
  id: "tx1",
  treasuryId: "t1",
  companyId: "c1",
  amount: 10,
  direction: "IN",
  status: "POSTED",
  voucherType: "RECEIPT",
  voucherNumber: "RCV-1",
  partyType: "SETTLEMENT",
  settlementId: "s1",
  isDeleted: false,
  reversedTransactionId: null,
  transferGroupId: null,
  transactionDate: new Date("2026-12-01T00:00:00Z"),
  createdAt: new Date("2026-12-01T00:00:00Z"),
  balanceAfter: 10,
  description: "تسوية معتمدة",
};

const treasury: Row = { id: "t1", openingBalance: 0, currentBalance: 10, allowNegative: true, isActive: true, companyId: "c1" };

const call = (body: Record<string, unknown>) =>
  PUT(
    new Request("http://localhost/api/settlements/s1", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: "s1" }) },
  );

describe("PUT /api/settlements/[id] unverify, against the real treasury reversal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(db));
    actor.mockResolvedValue({ id: "u1", role: "ACCOUNTANT" });
    db.settlement.findUnique.mockResolvedValue({ ...settlement });
    db.settlement.update.mockImplementation(async ({ data }: { data: Row }) => ({ ...settlement, ...data }));
    db.treasury.findUnique.mockResolvedValue({ ...treasury });
    db.treasury.update.mockImplementation(async ({ data }: { data: Row }) => ({ ...treasury, ...data }));
    db.treasuryTransaction.findUnique.mockImplementation(async ({ where }: { where: Row }) => {
      if (where.id === voucher.id) return { ...voucher };
      // assertNotReversed looks up any reversal that points at this voucher.
      if (where.reversedTransactionId === voucher.id) return null;
      if (where.settlementId === voucher.settlementId) return { ...voucher };
      return null;
    });
    db.treasuryTransaction.findFirst.mockResolvedValue(null);
    db.treasuryTransaction.findMany.mockResolvedValue([{ ...voucher }]);
    db.treasuryTransaction.update.mockResolvedValue({ ...voucher, isDeleted: true, status: "CANCELLED" });
    db.treasuryTransactionAudit.create.mockResolvedValue({ id: "audit1" });
  });

  it("reverses the voucher through the real code and reopens the settlement", async () => {
    const res = await call({ unverify: true, reason: "اتعملت غلط" });
    expect(res.status).toBe(200);

    // The voucher is soft-deleted by the real treasury code, with an audit row.
    expect(db.treasuryTransaction.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ isDeleted: true, status: "CANCELLED" }) }),
    );
    expect(db.treasuryTransactionAudit.create).toHaveBeenCalledTimes(1);
    // The treasury balance loses the receipt it was carrying.
    expect(db.treasury.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { currentBalance: 0 } }),
    );
    // And the settlement goes back to unverified with no treasury link.
    expect(db.settlement.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: "INITIAL", verifiedBy: null, treasuryId: null } }),
    );
  });

  it("frees the voucher's settlement link so a re-verification can post its own entry", async () => {
    const res = await call({ unverify: true, reason: "اتعملت غلط" });
    expect(res.status).toBe(200);
    expect(db.treasuryTransaction.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { settlementId: null } }),
    );
  });

  it("never deletes the settlement's own journal entry", async () => {
    // The rule is that a journal entry is never deleted: unverifying a
    // settlement cancels what it posted with a reversal entry carrying the
    // reason, and the original stays in the ledger. (The reversal entry itself
    // is covered in tests/lib/journal-reversal.test.ts.)
    const res = await call({ unverify: true, reason: "اتعملت غلط" });
    expect(res.status).toBe(200);
    expect(db.journalEntry.deleteMany).not.toHaveBeenCalled();
  });

  it("gives the transaction more than Prisma's five-second default, which is what used to time out", async () => {
    await call({ unverify: true, reason: "اتعملت غلط" });
    const options = db.$transaction.mock.calls[0]?.[1] as { timeout?: number } | undefined;
    expect(options?.timeout).toBeGreaterThanOrEqual(30_000);
  });

  it("still refuses without a reason", async () => {
    const res = await call({ unverify: true, reason: "  " });
    expect(res.status).toBe(400);
    expect(db.settlement.update).not.toHaveBeenCalled();
  });

  it("still refuses a settlement that is not verified", async () => {
    db.settlement.findUnique.mockResolvedValue({ ...settlement, status: "INITIAL" });
    const res = await call({ unverify: true, reason: "اتعملت غلط" });
    expect(res.status).toBe(409);
    expect(db.settlement.update).not.toHaveBeenCalled();
  });

  it("still refuses a role that cannot verify", async () => {
    actor.mockResolvedValue({ id: "u2", role: "SALES_EMPLOYEE" });
    const res = await call({ unverify: true, reason: "اتعملت غلط" });
    expect(res.status).toBe(403);
    expect(db.treasuryTransaction.update).not.toHaveBeenCalled();
  });
});
