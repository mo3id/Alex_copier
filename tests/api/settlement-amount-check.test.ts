import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A settlement's amount is checked against the figure the system computes for
 * the party: the customer's remaining debt, or the engineer's custody balance.
 * When they differ the save stops with the three numbers and only proceeds once
 * the person has chosen what happens to the difference.
 */

const mocks = vi.hoisted(() => ({
  db: {
    customer: { findUnique: vi.fn() },
    engineer: { findUnique: vi.fn() },
    company: { findUnique: vi.fn() },
    user: { findUnique: vi.fn() },
    settlement: { findFirst: vi.fn() },
  } as Record<string, any>,
  actor: vi.fn(),
  create: vi.fn(),
  statement: vi.fn(),
}));

vi.mock("@/lib/auth-helpers", () => ({
  requirePageAccess: mocks.actor,
  requireAction: mocks.actor,
  requireAuth: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
vi.mock("@/lib/notifications", () => ({ notifySettlementPendingVerification: vi.fn(async () => undefined) }));
vi.mock("@/lib/audit", () => ({
  claimAudit: vi.fn(),
  auditTransaction: vi.fn(async (fn: (tx: unknown) => unknown) => fn({})),
  recordAudit: vi.fn(),
}));
vi.mock("@/lib/engineer-statement", () => ({ buildEngineerStatement: mocks.statement }));
vi.mock("@/lib/settlements/create-settlement", () => ({ createSettlementInTx: mocks.create }));

import { POST } from "@/app/api/settlements/route";

function post(body: Record<string, unknown>) {
  return POST(
    new Request("http://localhost/api/settlements", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

const base = {
  companyId: "c1",
  reason: "تحصيل من العميل",
  paymentMethod: "CASH",
  direction: "ADDITION",
  treasuryId: "t1",
};

describe("POST /api/settlements checks the amount against the system figure", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.actor.mockResolvedValue({ id: "u1", role: "ACCOUNTANT" });
    mocks.db.company.findUnique.mockResolvedValue({ id: "c1" });
    mocks.db.user.findUnique.mockResolvedValue({ id: "u1", name: "المحاسب" });
    mocks.db.settlement.findFirst.mockResolvedValue(null);
    mocks.db.customer.findUnique.mockResolvedValue({ id: "cust1", remainingDebt: 1000 });
    mocks.db.engineer.findUnique.mockResolvedValue({ id: "eng1" });
    mocks.create.mockImplementation(async (_tx: unknown, input: unknown) => ({
      id: "s1",
      settlementNumber: "SET-1",
      amount: (input as { amount: number }).amount,
      collector: { name: "المحاسب" },
    }));
  });

  it("refuses an amount above the customer's debt and carries the three numbers", async () => {
    const res = await post({ ...base, customerId: "cust1", amount: 1200 });
    expect(res.status).toBe(409);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.code).toBe("SETTLEMENT_AMOUNT_MISMATCH");
    expect(body.expected).toBe(1000);
    expect(body.actual).toBe(1200);
    expect(body.difference).toBe(200);
    expect(body.resolutions).toEqual(["CREDIT_BALANCE", "CASH_REFUND"]);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("refuses an amount below the customer's debt", async () => {
    const res = await post({ ...base, customerId: "cust1", amount: 900 });
    expect(res.status).toBe(409);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.difference).toBe(-100);
  });

  it("saves the excess as credit when that is the choice", async () => {
    const res = await post({ ...base, customerId: "cust1", amount: 1200, differenceResolution: "CREDIT_BALANCE" });
    expect(res.status).toBe(201);
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(mocks.create.mock.calls[0][1]).toMatchObject({
      amount: 1200,
      difference: 200,
      differenceResolution: "CREDIT_BALANCE",
    });
  });

  it("gives the excess back as cash when that is the choice", async () => {
    const res = await post({ ...base, customerId: "cust1", amount: 1200, differenceResolution: "CASH_REFUND" });
    expect(res.status).toBe(201);
    expect(mocks.create.mock.calls[0][1]).toMatchObject({
      amount: 1200,
      difference: 200,
      differenceResolution: "CASH_REFUND",
    });
  });

  it("saves an exact amount without asking anything", async () => {
    const res = await post({ ...base, customerId: "cust1", amount: 1000 });
    expect(res.status).toBe(201);
    expect(mocks.create.mock.calls[0][1]).toMatchObject({ difference: 0 });
  });

  it("checks an engineer against their custody balance", async () => {
    mocks.statement.mockResolvedValue({ closingBalance: 4200 });
    const res = await post({ ...base, engineerId: "eng1", amount: 4000 });
    expect(res.status).toBe(409);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.expected).toBe(4200);
    expect(body.difference).toBe(-200);
  });

  it("does not force a party: a settlement with no party saves", async () => {
    const res = await post({ ...base, amount: 777 });
    expect(res.status).toBe(201);
    expect(mocks.create.mock.calls[0][1]).toMatchObject({ amount: 777, difference: 0 });
  });

  it("rejects a resolution it does not know", async () => {
    const res = await post({ ...base, customerId: "cust1", amount: 1200, differenceResolution: "KEEP_IT" });
    expect(res.status).toBe(409);
  });
});
