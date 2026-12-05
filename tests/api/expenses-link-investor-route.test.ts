import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  prisma: {
    expense: { findUnique: vi.fn() },
    investor: { findUnique: vi.fn() },
    treasuryTransaction: { update: vi.fn() },
    $transaction: vi.fn(),
  },
  requireRole: vi.fn(),
  requireAuth: vi.fn(),
  postTreasuryTransaction: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/auth-helpers", () => ({
  requireRole: mocks.requireRole,
  requireAuth: mocks.requireAuth,
}));
vi.mock("@/lib/treasury", async () => {
  const actual = await vi.importActual<typeof import("@/lib/treasury")>("@/lib/treasury");
  return { ...actual, postTreasuryTransaction: mocks.postTreasuryTransaction };
});

import { POST } from "@/app/api/expenses/[id]/link-investor/route";

const gm = { id: "gm_1", role: "GENERAL_MANAGER" };
const baseExpense = {
  id: "exp_1",
  companyId: "cmp_1",
  amount: 2500,
  date: new Date("2026-02-01T00:00:00.000Z"),
  category: "ايجار",
  description: "ايجار فبراير",
  categoryId: "cat_1",
  treasuryId: null,
  treasuryTransaction: null,
};

function call(body: object) {
  return POST(
    new Request("http://localhost/api/expenses/exp_1/link-investor", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: "exp_1" }) },
  );
}

describe("POST /api/expenses/[id]/link-investor", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireRole.mockResolvedValue(gm);
    mocks.prisma.expense.findUnique.mockResolvedValue(baseExpense);
    mocks.prisma.investor.findUnique.mockResolvedValue({ id: "inv_1", companyId: "cmp_1", isActive: true });
    mocks.prisma.$transaction.mockImplementation(async (cb: (tx: typeof mocks.prisma) => Promise<unknown>) => cb(mocks.prisma));
    mocks.postTreasuryTransaction.mockResolvedValue({ id: "tx_new" });
  });

  it("rejects users who are not the general manager", async () => {
    mocks.requireRole.mockResolvedValue(null);
    mocks.requireAuth.mockResolvedValue({ id: "u", role: "ACCOUNTANT" });
    const res = await call({ investorId: "inv_1" });
    expect(res.status).toBe(403);
  });

  it("creates a payment voucher when the expense has none", async () => {
    const res = await call({ investorId: "inv_1", treasuryId: "tr_1" });
    expect(res.status).toBe(200);
    expect(mocks.postTreasuryTransaction).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        companyId: "cmp_1",
        treasuryId: "tr_1",
        direction: "OUT",
        voucherType: "PAYMENT",
        amount: 2500,
        partyType: "INVESTOR",
        investorId: "inv_1",
        expenseId: "exp_1",
        skipSideEffects: true,
      }),
    );
  });

  it("links an existing live voucher without posting a new one", async () => {
    mocks.prisma.expense.findUnique.mockResolvedValue({
      ...baseExpense,
      treasuryTransaction: {
        id: "tx_1",
        partyType: "EXPENSE",
        isDeleted: false,
        status: "POSTED",
        reversedTransactionId: null,
      },
    });
    const res = await call({ investorId: "inv_1" });
    expect(res.status).toBe(200);
    expect(mocks.prisma.treasuryTransaction.update).toHaveBeenCalledWith({
      where: { id: "tx_1" },
      data: { partyType: "INVESTOR", investorId: "inv_1" },
    });
    expect(mocks.postTreasuryTransaction).not.toHaveBeenCalled();
  });
});
