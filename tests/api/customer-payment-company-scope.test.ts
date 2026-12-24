import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  action: vi.fn(),
  auth: vi.fn(),
  customer: vi.fn(),
  company: vi.fn(),
  auditTransaction: vi.fn(),
}));

vi.mock("@/lib/auth-helpers", () => ({
  requireAction: mocks.action,
  requirePageAccess: mocks.action,
  requireAuth: mocks.auth,
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    customer: { findUnique: mocks.customer },
    company: { findUnique: mocks.company },
  },
}));

vi.mock("@/lib/audit", () => ({ auditTransaction: mocks.auditTransaction }));

import { POST } from "@/app/api/customers/[id]/payments/route";

const post = (body: unknown) =>
  POST(
    new Request("http://localhost/api/customers/cust1/payments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: "cust1" }) },
  );

/**
 * Customers are shared across the group (client decision, 21/12), so a customer
 * is not another company's record — but the money is. The collection is booked
 * into a company's treasury and moves that company's balance, so a user scoped
 * to one company must not collect into another.
 */
describe("POST /api/customers/[id]/payments — company scope", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.customer.mockResolvedValue({ id: "cust1", remainingDebt: 500, engineerId: null });
    mocks.company.mockResolvedValue({ id: "c2" });
  });

  it("refuses a collection into another company's treasury", async () => {
    mocks.action.mockResolvedValue({ id: "u1", role: "SALES", companyId: "c1", companyAccessIds: [] });

    const res = await post({ amount: 100, companyId: "c2", treasuryId: "t2", paymentMethod: "CASH" });
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("CROSS_COMPANY");
    expect(mocks.auditTransaction).not.toHaveBeenCalled();
  });

  it("lets the same user collect into their own company", async () => {
    mocks.action.mockResolvedValue({ id: "u1", role: "SALES", companyId: "c1", companyAccessIds: [] });
    mocks.company.mockResolvedValue({ id: "c1" });

    await post({ amount: 100, companyId: "c1", treasuryId: "t1", paymentMethod: "CASH" });
    // Past the guard: the route opens the payment transaction.
    expect(mocks.auditTransaction).toHaveBeenCalled();
  });
});
