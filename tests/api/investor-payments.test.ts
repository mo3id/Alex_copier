import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const tx = {
    treasury: { findUnique: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
    treasuryTransaction: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      aggregate: vi.fn(async () => ({ _sum: { amount: 0 } })),
    },
    account: { findFirst: vi.fn(async () => ({ id: "acc-1", code: "1001" })) },
    accountingRoleMap: { findUnique: vi.fn(async () => null) },
    journalEntry: {
      create: vi.fn(async () => ({ id: "je-1" })),
      count: vi.fn(async () => 0),
      findMany: vi.fn(async () => []),
      deleteMany: vi.fn(async () => ({ count: 0 })),
    },
    auditLog: { create: vi.fn(async () => ({ id: "audit-1" })) },
    investor: { findUnique: vi.fn() },
    investorDistributionCycle: { create: vi.fn(), delete: vi.fn() },
    investorDistribution: {
      create: vi.fn(),
      delete: vi.fn(),
      count: vi.fn(),
      aggregate: vi.fn(async () => ({ _sum: { amount: 45000 } })),
    },
  };

  const db = {
    investor: { findUnique: vi.fn() },
    treasuryTransaction: { findMany: vi.fn(), findUnique: vi.fn(), aggregate: vi.fn(async () => ({ _sum: { amount: 0 } })) },
    investorDistribution: { findUnique: vi.fn(), findMany: vi.fn(), aggregate: vi.fn(async () => ({ _sum: { amount: 45000 } })) },
    $transaction: vi.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
  };

  return {
    requireAuth: vi.fn(),
    requirePageAccess: vi.fn(),
    requireAction: vi.fn(),
    canPerformAction: vi.fn(),
    db,
    tx,
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: mocks.requireAuth,
  requirePageAccess: mocks.requirePageAccess,
  requireAction: mocks.requireAction,
  canPerformAction: mocks.canPerformAction,
}));
vi.mock("@/lib/api-errors", () => ({
  withApiErrors: (fn: unknown) => fn,
}));

import { GET, POST } from "@/app/api/investors/[id]/payments/route";
import { PUT, DELETE } from "@/app/api/investors/[id]/payments/[paymentId]/route";
import { POST as POST_PROFIT } from "@/app/api/investors/[id]/profits/route";
import { DELETE as DELETE_PROFIT } from "@/app/api/investors/[id]/profits/[distId]/route";

const ACTOR = { id: "u1", role: "GENERAL_MANAGER", companyId: "c1" };
const TREASURY = {
  id: "tr-1",
  companyId: "c1",
  name: "الخزينة الرئيسية",
  type: "CASH",
  currency: "EGP",
  isActive: true,
  isDefault: true,
  currentBalance: 10000,
  allowNegative: false,
};

describe("Investor Payments & Profits APIs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAuth.mockResolvedValue(ACTOR);
    mocks.requirePageAccess.mockResolvedValue(ACTOR);
    mocks.requireAction.mockResolvedValue(ACTOR);

    mocks.db.investorDistribution.findMany.mockResolvedValue([]);
    mocks.db.treasuryTransaction.findMany.mockResolvedValue([]);
    mocks.tx.treasury.findUnique.mockResolvedValue(TREASURY);
    mocks.tx.treasury.findFirst.mockResolvedValue(TREASURY);
    mocks.tx.treasury.update.mockResolvedValue({ currentBalance: -5000 });
    mocks.tx.treasuryTransaction.findFirst.mockResolvedValue(null);
    mocks.tx.treasuryTransaction.findUnique.mockResolvedValue(null);
    mocks.tx.treasuryTransaction.create.mockImplementation(async (args: { data: object }) => ({
      id: "tx-created-1",
      ...args.data,
    }));
  });

  it("refuses a payment above the due balance unless the advance is confirmed", async () => {
    mocks.db.investor.findUnique.mockResolvedValue({
      id: "inv-1",
      name: "محمد شحته",
      companyId: "c1",
      isActive: true,
      investedAmount: 0,
      ownershipPct: null,
      monthlyProfit: 0,
      createdAt: new Date("2026-01-01"),
    });

    const res = await POST(
      new Request("http://localhost/api/investors/inv-1/payments", {
        method: "POST",
        body: JSON.stringify({ amount: 500, paymentDate: "2026-12-03" }),
      }),
      { params: Promise.resolve({ id: "inv-1" }) },
    );

    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.code).toBe("ADVANCE_CONFIRMATION_REQUIRED");
    expect(mocks.tx.treasuryTransaction.create).not.toHaveBeenCalled();
  });

  it("POST /api/investors/[id]/payments posts Treasury PAYMENT linked to investor once the overdraft is accepted with a reason", async () => {
    // Paying past the treasury balance now needs the user's acceptance and a
    // written reason; the request body cannot grant the override to itself.
    mocks.canPerformAction.mockReturnValue(true);
    mocks.requireAction.mockResolvedValue({ ...ACTOR, permissions: {} });
    mocks.db.investor.findUnique.mockResolvedValue({
      id: "inv-1",
      name: "محمد شحته",
      companyId: "c1",
      isActive: true,
      investedAmount: 0,
      ownershipPct: null,
      monthlyProfit: 0,
      createdAt: new Date("2026-01-01"),
    });
    mocks.db.investor.findUnique.mockResolvedValue({
      id: "inv-1",
      companyId: "c1",
      isActive: true,
      name: "محمد شحته",
    });
    mocks.tx.investor.findUnique.mockResolvedValue({
      id: "inv-1",
      companyId: "c1",
      isActive: true,
    });
    // This treasury allows an overdraft, so the payment proceeds once the user
    // has accepted the numbers and written a reason.
    mocks.tx.treasury.findUnique.mockResolvedValue({ ...TREASURY, allowNegative: true, currentBalance: 0 });

    const res = await POST(
      new Request("http://localhost/api/investors/inv-1/payments", {
        method: "POST",
        body: JSON.stringify({
          amount: 15000,
          paymentDate: "2026-12-03",
          paymentMethod: "تحويل بنكي",
          notes: "دفعة من أرباح ديسمبر",
          clientRequestId: "req-inv-1",
          confirmAdvance: true,
          confirmInsufficientBalance: true,
          insufficientBalanceReason: "صرف أرباح قبل التحصيل",
        }),
      }),
      { params: Promise.resolve({ id: "inv-1" }) },
    );

    expect(res.status).toBe(201);
    expect(mocks.tx.treasury.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "tr-1" },
        data: { currentBalance: { increment: -15000 } },
      }),
    );
    expect(mocks.tx.treasuryTransaction.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          partyType: "INVESTOR",
          investorId: "inv-1",
          direction: "OUT",
          voucherType: "PAYMENT",
          amount: 15000,
        }),
      }),
    );
  });

  it("POST /api/investors/[id]/payments rejects inactive investor or zero amount", async () => {
    const badAmt = await POST(
      new Request("http://localhost/api/investors/inv-1/payments", {
        method: "POST",
        body: JSON.stringify({ amount: 0 }),
      }),
      { params: Promise.resolve({ id: "inv-1" }) },
    );
    expect(badAmt.status).toBe(400);

    mocks.db.investor.findUnique.mockResolvedValue({
      id: "inv-1",
      name: "مستثمر",
      companyId: "c1",
      isActive: false,
    });
    const inactiveRes = await POST(
      new Request("http://localhost/api/investors/inv-1/payments", {
        method: "POST",
        body: JSON.stringify({ amount: 1000 }),
      }),
      { params: Promise.resolve({ id: "inv-1" }) },
    );
    expect(inactiveRes.status).toBe(400);
    expect((await inactiveRes.json()).code).toBe("INVESTOR_INACTIVE");
  });

  it("GET /api/investors/[id]/payments returns only active non-reversed OUT payments", async () => {
    mocks.db.treasuryTransaction.findMany.mockResolvedValue([
      {
        id: "tx-1",
        voucherNumber: "PAY-1",
        voucherType: "PAYMENT",
        direction: "OUT",
        amount: 5000,
        reversedTransactionId: null,
      },
      {
        id: "tx-2",
        voucherNumber: "PAY-2",
        voucherType: "PAYMENT",
        direction: "OUT",
        amount: 3000,
        reversedTransactionId: null,
      },
      {
        id: "tx-rev-2",
        voucherNumber: "RCV-1",
        voucherType: "RECEIPT",
        direction: "IN",
        amount: 3000,
        reversedTransactionId: "tx-2",
      },
    ]);

    const res = await GET(new Request("http://localhost/api/investors/inv-1/payments"), {
      params: Promise.resolve({ id: "inv-1" }),
    });
    expect(res.status).toBe(200);
    const list = await res.json();
    expect(list.map((r: { id: string }) => r.id)).toEqual(["tx-1"]);
  });

  it("PUT /api/investors/[id]/payments/[paymentId] updates description/date in place when amount unchanged", async () => {
    mocks.db.treasuryTransaction.findUnique
      .mockResolvedValueOnce({
        id: "tx-1",
        companyId: "c1",
        treasuryId: "tr-1",
        partyType: "INVESTOR",
        investorId: "inv-1",
        direction: "OUT",
        voucherType: "PAYMENT",
        status: "POSTED",
        amount: 5000,
        transactionDate: new Date("2026-12-01"),
        description: "وصف قديم",
        reversedTransactionId: null,
        investor: { id: "inv-1", name: "محمد شحته" },
      });
    mocks.tx.treasuryTransaction.update.mockResolvedValue({
      id: "tx-1",
      amount: 5000,
      description: "وصف جديد",
    });

    const res = await PUT(
      new Request("http://localhost/api/investors/inv-1/payments/tx-1", {
        method: "PUT",
        body: JSON.stringify({ amount: 5000, description: "وصف جديد", paymentDate: "2026-12-02" }),
      }),
      { params: Promise.resolve({ id: "inv-1", paymentId: "tx-1" }) },
    );

    expect(res.status).toBe(200);
    expect(mocks.tx.treasuryTransaction.update).toHaveBeenCalled();
    expect(mocks.tx.treasuryTransaction.create).not.toHaveBeenCalled();
  });

  it("PUT /api/investors/[id]/payments/[paymentId] reverses old voucher and posts new one when amount changes", async () => {
    const existing = {
      id: "tx-1",
      companyId: "c1",
      treasuryId: "tr-1",
      partyType: "INVESTOR",
      investorId: "inv-1",
      direction: "OUT",
      voucherType: "PAYMENT",
      voucherNumber: "PAY-2026-0001",
      status: "POSTED",
      amount: 5000,
      transactionDate: new Date("2026-12-01"),
      description: "دفعة",
      reversedTransactionId: null,
      investor: { id: "inv-1", name: "محمد شحته" },
    };
    mocks.db.treasuryTransaction.findUnique
      .mockResolvedValueOnce(existing)
      .mockResolvedValueOnce(null);
    mocks.tx.treasuryTransaction.findUnique
      .mockResolvedValueOnce(existing) // assertTreasuryMovementPeriodOpen
      .mockResolvedValueOnce(existing) // inside reverseTreasuryTransaction
      .mockResolvedValueOnce(null); // alreadyReversed check
    mocks.db.investor.findUnique.mockResolvedValue({
      id: "inv-1",
      companyId: "c1",
      isActive: true,
      name: "محمد شحته",
    });
    mocks.tx.investor.findUnique.mockResolvedValue({
      id: "inv-1",
      companyId: "c1",
      isActive: true,
    });

    const res = await PUT(
      new Request("http://localhost/api/investors/inv-1/payments/tx-1", {
        method: "PUT",
        body: JSON.stringify({ amount: 7500 }),
      }),
      { params: Promise.resolve({ id: "inv-1", paymentId: "tx-1" }) },
    );

    expect(res.status).toBe(200);
    expect(mocks.tx.treasury.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { currentBalance: { increment: 5000 } } }),
    );
    expect(mocks.tx.treasury.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { currentBalance: { increment: -7500 } } }),
    );
  });

  it("DELETE /api/investors/[id]/payments/[paymentId] reverses the Treasury payout", async () => {
    const existing = {
      id: "tx-1",
      companyId: "c1",
      treasuryId: "tr-1",
      partyType: "INVESTOR",
      investorId: "inv-1",
      direction: "OUT",
      voucherType: "PAYMENT",
      voucherNumber: "PAY-2026-0001",
      status: "POSTED",
      amount: 5000,
      transactionDate: new Date("2026-12-01"),
      description: "دفعة",
      reversedTransactionId: null,
      investor: { id: "inv-1", name: "محمد شحته" },
    };
    mocks.db.treasuryTransaction.findUnique.mockResolvedValueOnce(existing);
    mocks.tx.treasuryTransaction.findUnique
      .mockResolvedValueOnce(existing)
      .mockResolvedValueOnce(null);

    const res = await DELETE(new Request("http://localhost/api/investors/inv-1/payments/tx-1", { method: "DELETE" }), {
      params: Promise.resolve({ id: "inv-1", paymentId: "tx-1" }),
    });

    expect(res.status).toBe(200);
    expect(mocks.tx.treasury.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { currentBalance: { increment: 5000 } } }),
    );
  });

  it("POST /api/investors/[id]/profits and DELETE /api/investors/[id]/profits/[distId] manage custom profit records", async () => {
    mocks.db.investor.findUnique.mockResolvedValue({ id: "inv-1", name: "محمد شحته" });
    mocks.tx.investorDistributionCycle.create.mockResolvedValue({ id: "cyc-1" });
    mocks.tx.investorDistribution.create.mockResolvedValue({
      id: "dist-1",
      cycleId: "cyc-1",
      investorId: "inv-1",
      amount: 45000,
    });

    const createRes = await POST_PROFIT(
      new Request("http://localhost/api/investors/inv-1/profits", {
        method: "POST",
        body: JSON.stringify({ amount: 45000, profitDate: "2026-12-01", notes: "توزيع ديسمبر" }),
      }),
      { params: Promise.resolve({ id: "inv-1" }) },
    );
    expect(createRes.status).toBe(201);

    mocks.db.investorDistribution.findUnique.mockResolvedValue({
      id: "dist-1",
      investorId: "inv-1",
      cycleId: "cyc-1",
      amount: 45000,
      investor: { companyId: "c1" },
    });
    mocks.tx.investorDistribution.aggregate.mockResolvedValue({ _sum: { amount: 45000 } });
    mocks.tx.treasuryTransaction.aggregate.mockResolvedValue({ _sum: { amount: 0 } });
    mocks.tx.investorDistribution.count.mockResolvedValue(0);

    const delRes = await DELETE_PROFIT(
      new Request("http://localhost/api/investors/inv-1/profits/dist-1", { method: "DELETE" }),
      { params: Promise.resolve({ id: "inv-1", distId: "dist-1" }) },
    );
    expect(delRes.status).toBe(200);
    expect(mocks.tx.investorDistribution.delete).toHaveBeenCalledWith({ where: { id: "dist-1" } });
    expect(mocks.tx.investorDistributionCycle.delete).toHaveBeenCalledWith({ where: { id: "cyc-1" } });
  });
});
