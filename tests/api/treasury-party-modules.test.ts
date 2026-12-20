import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const tx = {
    auditLog: { create: vi.fn(async () => ({ id: "audit-1" })) },
  };
  return {
    prisma: {
      $transaction: vi.fn(),
      employee: { findMany: vi.fn() },
      investor: { findMany: vi.fn() },
      contract: { findMany: vi.fn() },
      employeeAdvance: { findMany: vi.fn() },
      employeeLoan: { findMany: vi.fn() },
    },
    requireAuth: vi.fn(),
    requirePageAccess: vi.fn(),
    requireAction: vi.fn(),
    postTreasuryTransaction: vi.fn(),
    postTreasuryTransfer: vi.fn(),
    tx,
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: mocks.requireAuth,
  requirePageAccess: mocks.requirePageAccess,
  requireAction: mocks.requireAction,
}));
vi.mock("@/lib/api-errors", () => ({
  withApiErrors: (fn: unknown) => fn,
}));
vi.mock("@/lib/treasury", () => ({
  TreasuryError: class TreasuryError extends Error {
    code: string;
    status: number;
    constructor(message: string, code: string, status = 400) {
      super(message);
      this.code = code;
      this.status = status;
    }
  },
  postTreasuryTransaction: mocks.postTreasuryTransaction,
  postTreasuryTransfer: mocks.postTreasuryTransfer,
}));

import { GET as getPartyOptions } from "@/app/api/treasury/party-options/route";
import { POST as postTreasury } from "@/app/api/treasury/transactions/route";

const jsonRequest = (url: string, body: object) =>
  new Request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

describe("treasury party module APIs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.prisma.employee.findMany.mockResolvedValue([]);
    mocks.prisma.investor.findMany.mockResolvedValue([]);
    mocks.prisma.contract.findMany.mockResolvedValue([]);
    mocks.prisma.employeeAdvance.findMany.mockResolvedValue([]);
    mocks.prisma.employeeLoan.findMany.mockResolvedValue([]);
    mocks.prisma.$transaction.mockImplementation(
      async (callback: (tx: typeof mocks.tx) => Promise<unknown>) => callback(mocks.tx),
    );
    mocks.postTreasuryTransaction.mockResolvedValue({ id: "tx-1" });
  });

  it("scopes party options to the actor company and links contracts by customer ledger", async () => {
    mocks.requirePageAccess.mockResolvedValue({
      id: "user-1",
      role: "COMPANY_MANAGER",
      companyId: "company-1",
    });

    const res = await getPartyOptions(
      new Request("http://localhost/api/treasury/party-options?companyId=company-2"),
    );

    expect(res.status).toBe(200);
    expect(mocks.prisma.employee.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ companyId: "company-1" }) }),
    );
    expect(mocks.prisma.contract.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          customer: { ledgers: { some: { companyId: "company-1" } } },
        }),
      }),
    );
  });

  it("requires an explicit company for group-level party options", async () => {
    mocks.requirePageAccess.mockResolvedValue({
      id: "user-1",
      role: "GENERAL_MANAGER",
      companyId: null,
    });

    const res = await getPartyOptions(new Request("http://localhost/api/treasury/party-options"));

    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("COMPANY_REQUIRED");
  });

  it("forwards all new voucher party fields to the posting service", async () => {
    mocks.requireAction.mockResolvedValue({
      id: "user-1",
      role: "GENERAL_MANAGER",
      companyId: null,
    });

    const res = await postTreasury(
      jsonRequest("http://localhost/api/treasury/transactions", {
        companyId: "company-1",
        voucherType: "RECEIPT",
        partyType: "MAINTENANCE_CONTRACT",
        contractId: "contract-1",
        amount: 250,
        transactionDate: "2026-12-01",
        description: "تتحصيل عقد",
      }),
    );

    expect(res.status).toBe(201);
    expect(mocks.postTreasuryTransaction).toHaveBeenCalledWith(
      mocks.tx,
      expect.objectContaining({
        companyId: "company-1",
        voucherType: "RECEIPT",
        partyType: "MAINTENANCE_CONTRACT",
        contractId: "contract-1",
        employeeId: null,
        advanceId: null,
        loanId: null,
        investorId: null,
      }),
    );
  });

  it("rejects an invalid employee payment kind before posting", async () => {
    mocks.requireAction.mockResolvedValue({
      id: "user-1",
      role: "GENERAL_MANAGER",
      companyId: null,
    });

    const res = await postTreasury(
      jsonRequest("http://localhost/api/treasury/transactions", {
        companyId: "company-1",
        voucherType: "PAYMENT",
        partyType: "EMPLOYEE",
        employeeId: "employee-1",
        employeePaymentKind: "BONUS",
        amount: 250,
        transactionDate: "2026-12-01",
        description: "صرف",
      }),
    );

    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("INVALID_EMPLOYEE_PAYMENT_KIND");
    expect(mocks.postTreasuryTransaction).not.toHaveBeenCalled();
  });
});
