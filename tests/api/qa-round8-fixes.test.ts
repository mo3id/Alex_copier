import { beforeEach, describe, expect, it, vi } from "vitest";
import { treasuryMoneyFormatter } from "@/components/reports/format";

const mocks = vi.hoisted(() => {
  const db: Record<string, any> = {
    leaveRequest: { findMany: vi.fn() },
    expense: { findUnique: vi.fn(), findUniqueOrThrow: vi.fn(), update: vi.fn() },
    company: { findUnique: vi.fn() },
    investor: { findUnique: vi.fn() },
    treasuryTransaction: { findUnique: vi.fn(), update: vi.fn() },
    contract: { create: vi.fn(), findFirst: vi.fn() },
    customer: { findUnique: vi.fn() },
    treasury: { findUnique: vi.fn() },
    $transaction: vi.fn(),
  };
  db.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(db));
  return {
    db,
    actor: vi.fn(),
    postTreasuryTransaction: vi.fn(),
    reverseTreasuryTransaction: vi.fn(),
    validateTreasuryForCompany: vi.fn(),
    ensureDefaultTreasury: vi.fn(),
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: mocks.actor,
  requirePageAccess: mocks.actor,
  requireAction: mocks.actor,
}));
vi.mock("@/lib/hr/hr-notifications", () => ({
  notifyLeaveRequested: vi.fn(),
  notifyLeaveReviewed: vi.fn(),
}));
vi.mock("@/lib/treasury", () => {
  class MockTreasuryError extends Error {
    code: string;
    status: number;
    constructor(message: string, code: string, status = 400) {
      super(message);
      this.code = code;
      this.status = status;
    }
  }
  return {
    TreasuryError: MockTreasuryError,
    postTreasuryTransaction: mocks.postTreasuryTransaction,
    reverseTreasuryTransaction: mocks.reverseTreasuryTransaction,
    validateTreasuryForCompany: mocks.validateTreasuryForCompany,
    ensureDefaultTreasury: mocks.ensureDefaultTreasury,
  };
});

import { GET as getLeaves } from "@/app/api/hr/leaves/route";
import { POST as createContract } from "@/app/api/contracts/route";
import { PUT as updateExpense } from "@/app/api/expenses/[id]/route";
import { postInterCompanyTreasury } from "@/lib/intercompany-treasury";

describe("QA Round 8 fixes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.db.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(mocks.db));
    mocks.actor.mockResolvedValue({
      id: "user_1",
      role: "ACCOUNTANT",
      companyId: "c1",
      companyAccessIds: ["c1", "c2"],
    });
  });

  it("M5: treasuryMoneyFormatter keeps up to 2 decimal places without rounding to whole EGP", () => {
    expect(treasuryMoneyFormatter(-12.5, "en")).toContain("-EGP 12.50");
    expect(treasuryMoneyFormatter(57.5, "en")).toContain("57.50");
    expect(treasuryMoneyFormatter(100, "en")).toContain("100");
  });

  it("M9.1: postInterCompanyTreasury formats negative balance & amount in insufficient warning", async () => {
    mocks.validateTreasuryForCompany.mockResolvedValue("tr_pay");
    mocks.ensureDefaultTreasury.mockResolvedValue({ id: "tr_sell", companyId: "c1" });
    mocks.db.treasury.findUnique.mockResolvedValue({
      id: "tr_pay",
      name: "خزينة الاختبار",
      currentBalance: -24890,
    });

    await expect(
      postInterCompanyTreasury(mocks.db as never, {
        invoiceNumber: "IC-1",
        fromCompanyId: "c1",
        toCompanyId: "c2",
        amount: 1500,
        actorId: "u1",
        toTreasuryId: "tr_pay",
      }),
    ).rejects.toMatchObject({
      code: "INTERCOMPANY_TREASURY_INSUFFICIENT",
      status: 409,
      message: expect.stringContaining("-24,890.00 ج.م"),
    });
  });

  it("M4: GET /api/hr/leaves includes employees across all granted UserCompanyAccess companies", async () => {
    mocks.actor.mockResolvedValueOnce({
      id: "user_1",
      role: "COMPANY_MANAGER",
      companyId: "c1",
      companyAccessIds: ["c1", "c2"],
    });
    mocks.db.leaveRequest.findMany.mockResolvedValue([]);
    const res = await getLeaves(new Request("http://localhost/api/hr/leaves"));
    expect(res.status).toBe(200);
    expect(mocks.db.leaveRequest.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          Employee: { companyId: { in: ["c1", "c2"] } },
        }),
      }),
    );
  });

  it("T1: POST /api/contracts forwards selected treasuryId to postTreasuryTransaction", async () => {
    mocks.db.customer.findUnique.mockResolvedValue({ id: "cust_1" });
    mocks.db.contract.findFirst.mockResolvedValue({ contractNumber: "CTR-2026-0001" });
    mocks.db.contract.create.mockResolvedValue({ id: "ctr_1", contractType: "MAINTENANCE_ONLY" });

    const res = await createContract(
      new Request("http://api/contracts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyId: "c1",
          customerId: "cust_1",
          contractType: "MAINTENANCE_ONLY",
          billingCycle: "MONTHLY",
          startDate: "2026-01-01",
          endDate: "2027-01-01",
          value: 500,
          amountPaid: 500,
          paymentMethod: "CASH",
          treasuryId: "tr_custom",
        }),
      }),
    );

    expect(res.status).toBe(201);
    expect(mocks.postTreasuryTransaction).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        companyId: "c1",
        treasuryId: "tr_custom",
        amount: 500,
      }),
    );
  });

  it("M7: PUT /api/expenses/[id] blocks linking investor without live voucher unless confirmCreateVoucher=true", async () => {
    mocks.db.expense.findUnique.mockResolvedValue({
      id: "exp_1",
      companyId: "c1",
      amount: 200,
      date: new Date("2026-01-05"),
      treasuryTransaction: null,
    });
    mocks.db.company.findUnique.mockResolvedValue({ id: "c1" });
    mocks.db.investor.findUnique.mockResolvedValue({ id: "inv_1", companyId: "c1", isActive: true });

    const blockedRes = await updateExpense(
      new Request("http://localhost/api/expenses/exp_1", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category: "مستثمرين",
          description: "دفعة",
          amount: 200,
          investorId: "inv_1",
        }),
      }),
      { params: Promise.resolve({ id: "exp_1" }) },
    );
    expect(blockedRes.status).toBe(409);
    const blockedBody = await blockedRes.json();
    expect(blockedBody.code).toBe("EXPENSE_NO_TREASURY_VOUCHER");
    expect(mocks.postTreasuryTransaction).not.toHaveBeenCalled();

    mocks.db.expense.update.mockResolvedValue({ id: "exp_1", treasuryId: "tr_1" });
    mocks.db.expense.findUniqueOrThrow.mockResolvedValue({ id: "exp_1", treasuryId: "tr_1" });
    const confirmedRes = await updateExpense(
      new Request("http://localhost/api/expenses/exp_1", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category: "مستثمرين",
          description: "دفعة",
          amount: 200,
          investorId: "inv_1",
          confirmCreateVoucher: true,
        }),
      }),
      { params: Promise.resolve({ id: "exp_1" }) },
    );
    expect(confirmedRes.status).toBe(200);
    expect(mocks.postTreasuryTransaction).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        partyType: "INVESTOR",
        investorId: "inv_1",
        expenseId: "exp_1",
      }),
    );
  });
});
