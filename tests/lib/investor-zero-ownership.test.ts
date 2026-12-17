import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAction: vi.fn(),
  requireAuth: vi.fn(),
  requirePageAccess: vi.fn(),
  prisma: {
    company: { findUnique: vi.fn() },
    investor: { create: vi.fn(), findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn() },
    investorDistributionCycle: { create: vi.fn(), findMany: vi.fn(), findFirst: vi.fn() },
    $transaction: vi.fn(),
  },
}));

vi.mock("@/lib/auth-helpers", () => ({
  requireAction: mocks.requireAction,
  requireAuth: mocks.requireAuth,
  requirePageAccess: mocks.requirePageAccess,
}));
vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/treasury", () => ({
  ensureDefaultTreasury: vi.fn(),
  postTreasuryTransaction: vi.fn(),
}));
vi.mock("@/lib/api-errors", () => ({
  withApiErrors: (handler: (...args: never[]) => unknown) => handler,
  // The shared guard answer: the tests care about the status and the code.
  authFailure: (authed: unknown) =>
    Response.json({ code: authed ? "FORBIDDEN" : "UNAUTHORIZED" }, { status: authed ? 403 : 401 }),
}));

import { zeroOwnershipWarning } from "@/lib/investor-warnings";
import { POST as createInvestor } from "@/app/api/investors/route";
import { PUT as updateInvestor } from "@/app/api/investors/[id]/route";
import { POST as distributeProfits } from "@/app/api/investors/distributions/route";

describe("0% investor ownership and profit distribution", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAction.mockResolvedValue({ id: "u1", role: "GENERAL_MANAGER" });
    mocks.prisma.company.findUnique.mockResolvedValue({ id: "co1" });
    mocks.prisma.investorDistributionCycle.findFirst.mockResolvedValue(null);
    mocks.prisma.$transaction.mockImplementation(async (fn: (tx: typeof mocks.prisma) => unknown) => fn(mocks.prisma));
  });

  it("returns a ZERO_OWNERSHIP warning", () => {
    expect(zeroOwnershipWarning().code).toBe("ZERO_OWNERSHIP");
  });

  it("allows creating an investor with 0% ownership and returns ZERO_OWNERSHIP warning", async () => {
    mocks.prisma.investor.create.mockResolvedValue({
      id: "inv-0",
      name: "test investor",
      ownershipPct: 0,
      investedAmount: 0,
      monthlyProfit: 0,
    });
    const res = await createInvestor(new Request("http://localhost/api/investors", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "test investor", companyId: "co1", ownershipPct: 0 }),
    }));
    expect(res.status).toBe(201);
    const data = await res.json();
    expect(data.warnings).toHaveLength(1);
    expect(data.warnings[0].code).toBe("ZERO_OWNERSHIP");
  });

  it("allows updating an investor to 0% ownership and returns ZERO_OWNERSHIP warning", async () => {
    mocks.prisma.investor.findUnique.mockResolvedValue({
      id: "inv-0",
      name: "test investor",
      companyId: "co1",
      investedAmount: 1000,
      monthlyProfit: 0,
      ownershipPct: 50,
    });
    mocks.prisma.investor.update.mockResolvedValue({
      id: "inv-0",
      name: "test investor",
      ownershipPct: 0,
    });
    const res = await updateInvestor(
      new Request("http://localhost/api/investors/inv-0", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ownershipPct: 0 }),
      }),
      { params: Promise.resolve({ id: "inv-0" }) },
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.warnings[0].code).toBe("ZERO_OWNERSHIP");
  });

  it("distributes profits with a 0% investor without errors or NaN", async () => {
    mocks.prisma.investor.findMany.mockResolvedValue([
      { id: "inv-0", name: "zero", ownershipPct: 0, isActive: true },
      { id: "inv-1", name: "full", ownershipPct: 100, isActive: true },
    ]);
    mocks.prisma.investorDistributionCycle.create.mockImplementation(async ({ data }: { data: unknown }) => data);

    const res = await distributeProfits(new Request("http://localhost/api/investors/distributions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ cycleDate: "2026-12-04", totalProfit: 5000, companyId: "co1" }),
    }));
    expect(res.status).toBe(201);
    const created = mocks.prisma.investorDistributionCycle.create.mock.calls[0][0].data.distributions.create;
    expect(created).toEqual([
      { investorId: "inv-0", amount: 0 },
      { investorId: "inv-1", amount: 5000 },
    ]);
    for (const row of created) {
      expect(Number.isNaN(row.amount)).toBe(false);
    }
  });

  it("returns 400 instead of NaN when totalOwnership is 0", async () => {
    mocks.prisma.investor.findMany.mockResolvedValue([
      { id: "inv-0", name: "zero", ownershipPct: 0, isActive: true },
    ]);
    const res = await distributeProfits(new Request("http://localhost/api/investors/distributions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ cycleDate: "2026-12-04", totalProfit: 5000, companyId: "co1" }),
    }));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "NO_ACTIVE_INVESTORS" });
  });
});
