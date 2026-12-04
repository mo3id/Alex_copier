import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const db: Record<string, any> = {
    settlement: { findUnique: vi.fn(), update: vi.fn() },
    treasuryTransaction: { findUnique: vi.fn() },
    $transaction: vi.fn(),
  };
  return {
    db,
    actor: vi.fn(),
    post: vi.fn(),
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
  TreasuryError: class TreasuryError extends Error {},
}));

import { PUT } from "@/app/api/settlements/[id]/route";

const call = () =>
  PUT(
    new Request("http://localhost/api/settlements/s1", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ postToTreasury: true }),
    }),
    { params: Promise.resolve({ id: "s1" }) },
  );

const settlement = { id: "s1", status: "VERIFIED", companyId: "c1", amount: 100, direction: "ADDITION", settlementNumber: "RET-1", reason: "x", customerId: null, treasuryId: null };

describe("PUT /api/settlements/[id] postToTreasury (T36)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.db.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(mocks.db));
    mocks.actor.mockResolvedValue({ id: "u1", role: "ACCOUNTANT" });
    mocks.db.settlement.findUnique.mockResolvedValue(settlement);
  });

  it("posts a missing treasury entry once", async () => {
    mocks.db.treasuryTransaction.findUnique.mockResolvedValue(null);
    const res = await call();
    expect(res.status).toBe(200);
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(mocks.post.mock.calls[0][1]).toMatchObject({ direction: "IN", amount: 100, settlementId: "s1" });
  });

  it("refuses when an entry already exists", async () => {
    mocks.db.treasuryTransaction.findUnique.mockResolvedValue({ id: "x" });
    const res = await call();
    expect(res.status).toBe(409);
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it("refuses a role that cannot verify", async () => {
    mocks.actor.mockResolvedValue({ id: "u2", role: "SALES_EMPLOYEE" });
    const res = await call();
    expect(res.status).toBe(403);
    expect(mocks.post).not.toHaveBeenCalled();
  });
});
