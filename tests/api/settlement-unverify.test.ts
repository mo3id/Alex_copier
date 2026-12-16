import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const db: Record<string, any> = {
    settlement: { findUnique: vi.fn(), update: vi.fn() },
    customer: { update: vi.fn() },
    customerLedger: { upsert: vi.fn() },
    treasuryTransaction: { findUnique: vi.fn() },
    $transaction: vi.fn(),
  };
  return {
    db,
    actor: vi.fn(),
    post: vi.fn(),
    softDelete: vi.fn(),
  };
});

vi.mock("@/lib/auth-helpers", () => ({
  requirePageAccess: mocks.actor,
  requireAction: mocks.actor,
  requireAuth: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
vi.mock("@/lib/notifications", () => ({ notifySettlementVerified: vi.fn() }));
vi.mock("@/lib/treasury", () => ({
  ensureDefaultTreasury: vi.fn(async () => ({ id: "t1" })),
  validateTreasuryForCompany: vi.fn(async () => null),
  postTreasuryTransaction: mocks.post,
  softDeleteTreasuryTransaction: mocks.softDelete,
  TreasuryError: class TreasuryError extends Error {},
}));

import { PUT } from "@/app/api/settlements/[id]/route";

const settlement = {
  id: "s1",
  status: "VERIFIED",
  companyId: "c1",
  amount: 100,
  direction: "ADDITION",
  settlementNumber: "RET-1",
  reason: "x",
  customerId: "cust1",
  treasuryId: "t1",
};

const call = (body: Record<string, unknown>) =>
  PUT(
    new Request("http://localhost/api/settlements/s1", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: "s1" }) },
  );

describe("PUT /api/settlements/[id] unverify", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.db.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(mocks.db));
    mocks.actor.mockResolvedValue({ id: "u1", role: "ACCOUNTANT" });
    mocks.db.settlement.findUnique.mockResolvedValue(settlement);
    mocks.db.settlement.update.mockResolvedValue({ ...settlement, status: "INITIAL" });
    mocks.db.treasuryTransaction.findUnique.mockResolvedValue({ id: "tx1", isDeleted: false });
  });

  it("reverses the customer balance, the ledger and the treasury entry, and reopens the settlement", async () => {
    const res = await call({ unverify: true, reason: "اتحسبت على العميل الغلط" });
    expect(res.status).toBe(200);
    // ADDITION of 100 reduced the debt by 100, so undoing it adds 100 back.
    expect(mocks.db.customer.update).toHaveBeenCalledWith({
      where: { id: "cust1" },
      data: { remainingDebt: { increment: 100 } },
    });
    expect(mocks.db.customerLedger.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: { balance: { increment: 100 } } }),
    );
    expect(mocks.softDelete).toHaveBeenCalledTimes(1);
    expect(mocks.softDelete.mock.calls[0][1]).toBe("tx1");
    expect(mocks.db.settlement.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: "INITIAL", verifiedBy: null, treasuryId: null } }),
    );
  });

  it("reverses a SUBTRACTION the other way round", async () => {
    mocks.db.settlement.findUnique.mockResolvedValue({ ...settlement, direction: "SUBTRACTION" });
    const res = await call({ unverify: true, reason: "مبلغ غلط" });
    expect(res.status).toBe(200);
    expect(mocks.db.customer.update).toHaveBeenCalledWith({
      where: { id: "cust1" },
      data: { remainingDebt: { increment: -100 } },
    });
  });

  it("refuses without a reason", async () => {
    const res = await call({ unverify: true, reason: "  " });
    expect(res.status).toBe(400);
    expect(mocks.db.settlement.update).not.toHaveBeenCalled();
  });

  it("refuses a settlement that is not verified", async () => {
    mocks.db.settlement.findUnique.mockResolvedValue({ ...settlement, status: "INITIAL" });
    const res = await call({ unverify: true, reason: "مبلغ غلط" });
    expect(res.status).toBe(409);
    expect(mocks.db.settlement.update).not.toHaveBeenCalled();
  });

  it("refuses a role that cannot verify", async () => {
    mocks.actor.mockResolvedValue({ id: "u2", role: "SALES_EMPLOYEE" });
    const res = await call({ unverify: true, reason: "مبلغ غلط" });
    expect(res.status).toBe(403);
    expect(mocks.db.customer.update).not.toHaveBeenCalled();
  });
});
