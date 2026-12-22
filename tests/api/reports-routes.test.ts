import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  prisma: {
    contract: { findMany: vi.fn(), count: vi.fn(), aggregate: vi.fn() },
    engineer: { findMany: vi.fn(), count: vi.fn() },
    settlement: { aggregate: vi.fn() },
    expense: { aggregate: vi.fn() },
    machine: { findMany: vi.fn() },
    product: { findMany: vi.fn() },
    investorDistributionCycle: { findMany: vi.fn() },
    serviceRequest: { aggregate: vi.fn(), count: vi.fn() },
    treasury: { findMany: vi.fn() },
    treasuryTransaction: { aggregate: vi.fn(), findMany: vi.fn() },
  },
  requireAuth: vi.fn(),
  requirePageAccess: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: mocks.requireAuth,
  requirePageAccess: mocks.requirePageAccess,
}));

import { GET as overview } from "@/app/api/reports/route";
import { GET as contracts } from "@/app/api/reports/contracts/route";
import { GET as engineers } from "@/app/api/reports/engineers/route";
import { GET as cash } from "@/app/api/reports/cash/route";
import { GET as inspection } from "@/app/api/reports/inspection/route";
import { GET as warranties } from "@/app/api/reports/warranties/route";
import { GET as satisfaction } from "@/app/api/reports/satisfaction/route";
import { GET as investors } from "@/app/api/reports/investors/route";
import { GET as spareParts } from "@/app/api/reports/spare-parts/route";
import { marginForContractType } from "@/lib/reports";

const ROUTES = {
  overview,
  contracts,
  engineers,
  cash,
  inspection,
  warranties,
  satisfaction,
  investors,
  "spare-parts": spareParts,
} as const;

const signedIn = { id: "gm_1", role: "GENERAL_MANAGER" };

/** The handlers read the company filter off the URL, so they get a real request. */
function reportRequest(companyId?: string) {
  const qs = companyId ? `?companyId=${companyId}` : "";
  return new Request(`http://localhost/api/reports${qs}`);
}

/** Every prisma method the report loaders can reach. */
function allPrismaMocks() {
  return [
    ...Object.values(mocks.prisma.contract),
    ...Object.values(mocks.prisma.engineer),
    ...Object.values(mocks.prisma.settlement),
    ...Object.values(mocks.prisma.expense),
    ...Object.values(mocks.prisma.machine),
    ...Object.values(mocks.prisma.product),
    ...Object.values(mocks.prisma.investorDistributionCycle),
    ...Object.values(mocks.prisma.serviceRequest),
    ...Object.values(mocks.prisma.treasury),
    ...Object.values(mocks.prisma.treasuryTransaction),
  ];
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAuth.mockResolvedValue(signedIn);
  mocks.requirePageAccess.mockResolvedValue(signedIn);
  mocks.prisma.contract.findMany.mockResolvedValue([]);
  mocks.prisma.contract.count.mockResolvedValue(0);
  mocks.prisma.contract.aggregate.mockResolvedValue({ _sum: { value: null } });
  mocks.prisma.engineer.findMany.mockResolvedValue([]);
  mocks.prisma.engineer.count.mockResolvedValue(0);
  mocks.prisma.settlement.aggregate.mockResolvedValue({ _sum: { amount: null } });
  mocks.prisma.expense.aggregate.mockResolvedValue({ _sum: { amount: null } });
  mocks.prisma.machine.findMany.mockResolvedValue([]);
  mocks.prisma.product.findMany.mockResolvedValue([]);
  mocks.prisma.investorDistributionCycle.findMany.mockResolvedValue([]);
  mocks.prisma.serviceRequest.aggregate.mockResolvedValue({ _count: { _all: 0 }, _avg: { customerRating: null } });
  mocks.prisma.serviceRequest.count.mockResolvedValue(0);
  mocks.prisma.treasury.findMany.mockResolvedValue([]);
  mocks.prisma.treasuryTransaction.aggregate.mockResolvedValue({ _sum: { amount: null } });
  mocks.prisma.treasuryTransaction.findMany.mockResolvedValue([]);
});

describe("report routes ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â auth", () => {
  it.each(Object.keys(ROUTES))("%s answers 401 to an anonymous caller", async (name) => {
    mocks.requirePageAccess.mockResolvedValue(null);
    mocks.requireAuth.mockResolvedValue(null);
    const res = await ROUTES[name as keyof typeof ROUTES](reportRequest());
    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it.each(Object.keys(ROUTES))("%s answers 403 when the reports page is denied", async (name) => {
    mocks.requirePageAccess.mockResolvedValue(null);
    mocks.requireAuth.mockResolvedValue(signedIn);
    const res = await ROUTES[name as keyof typeof ROUTES](reportRequest());
    expect(res.status).toBe(403);
    await expect(res.json()).resolves.toMatchObject({ code: "FORBIDDEN" });
  });

  it.each(Object.keys(ROUTES))("%s queries nothing when access is denied", async (name) => {
    mocks.requirePageAccess.mockResolvedValue(null);
    mocks.requireAuth.mockResolvedValue(signedIn);
    await ROUTES[name as keyof typeof ROUTES](reportRequest());
    for (const mock of allPrismaMocks()) expect(mock).not.toHaveBeenCalled();
  });
});

describe("report routes ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â envelope", () => {
  it("wraps row reports in { rows }", async () => {
    const res = await contracts(reportRequest());
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ rows: [] });
  });

  it("returns the cash figures as { summary }", async () => {
    mocks.prisma.settlement.aggregate
      .mockResolvedValueOnce({ _sum: { amount: 500 } })
      .mockResolvedValueOnce({ _sum: { amount: 120 } });
    mocks.prisma.expense.aggregate.mockResolvedValue({ _sum: { amount: 300 } });

    const res = await cash(new Request("http://localhost/api/reports/cash"));
    const body = await res.json();
    expect(body).toEqual({
      summary: {
        totalCollected: 500, totalPendingVerification: 120, totalExpenses: 300, netCash: 200,
        treasuryBalance: 0, treasuryIn: 0, treasuryOut: 0,
        treasuryNetMovement: 0, treasuryOpeningBalance: 0, treasuries: [],
      },
    });
  });

  it("sums settlements in the database instead of reading every row", async () => {
    await cash(new Request("http://localhost/api/reports/cash"));
    expect(mocks.prisma.settlement.aggregate).toHaveBeenCalledWith(
      expect.objectContaining({ where: { status: "VERIFIED", direction: "ADDITION" } }),
    );
    expect(mocks.prisma.settlement.aggregate).toHaveBeenCalledWith(
      expect.objectContaining({ where: { status: "INITIAL", direction: "ADDITION" } }),
    );
    expect(mocks.prisma.settlement.aggregate).toHaveBeenCalledWith(
      expect.objectContaining({ where: { status: "VERIFIED", direction: "SUBTRACTION" } }),
    );
    expect(mocks.prisma.settlement.aggregate).toHaveBeenCalledWith(
      expect.objectContaining({ where: { status: "INITIAL", direction: "SUBTRACTION" } }),
    );
  });

  it("reports how many contracts actually have a value entered", async () => {
    mocks.prisma.contract.count.mockImplementation(async (args?: { where?: unknown }) => args?.where ? 0 : 373);
    mocks.prisma.contract.aggregate.mockResolvedValue({ _sum: { value: 0 } });

    const res = await overview(reportRequest());
    const body = await res.json();

    expect(body.summary).toMatchObject({ totalContracts: 373, totalContractValue: 0, contractsWithValue: 0 });
    expect(mocks.prisma.contract.count).toHaveBeenCalledWith({ where: { value: { gt: 0 } } });
  });

  it("uses the same treasury balance source as the treasury page on the overview", async () => {
    mocks.prisma.expense.aggregate.mockResolvedValue({ _sum: { amount: 100 } });
    mocks.prisma.treasury.findMany.mockResolvedValue([
      { id: "tr1", name: "Main", code: "MAIN", type: "CASH", currency: "EGP", currentBalance: -25030, companyId: "c1", company: null },
    ]);

    const body = await (await overview(reportRequest())).json();

    expect(body.summary.treasuryBalance).toBe(-25030);
    expect(body.summary.netCash).toBeUndefined();
  });
});

describe("report routes ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â each report only loads its own tables", () => {
  it("the contracts report never touches settlements, expenses, machines or products", async () => {
    await contracts(reportRequest());
    expect(mocks.prisma.contract.findMany).toHaveBeenCalled();
    for (const mock of [
      ...Object.values(mocks.prisma.settlement),
      ...Object.values(mocks.prisma.expense),
      ...Object.values(mocks.prisma.machine),
      ...Object.values(mocks.prisma.product),
    ]) {
      expect(mock).not.toHaveBeenCalled();
    }
  });

  it("the cash report never touches contracts, machines or products", async () => {
    await cash(new Request("http://localhost/api/reports/cash"));
    expect(mocks.prisma.settlement.aggregate).toHaveBeenCalled();
    for (const mock of [
      ...Object.values(mocks.prisma.contract),
      ...Object.values(mocks.prisma.machine),
      ...Object.values(mocks.prisma.product),
    ]) {
      expect(mock).not.toHaveBeenCalled();
    }
  });

  it("the spare parts report never touches contracts or settlements", async () => {
    await spareParts(reportRequest());
    expect(mocks.prisma.product.findMany).toHaveBeenCalled();
    for (const mock of [
      ...Object.values(mocks.prisma.contract),
      ...Object.values(mocks.prisma.settlement),
      ...Object.values(mocks.prisma.serviceRequest),
    ]) {
      expect(mock).not.toHaveBeenCalled();
    }
  });

  it("the overview loads counts rather than full tables", async () => {
    await overview(reportRequest());
    expect(mocks.prisma.contract.count).toHaveBeenCalled();
    expect(mocks.prisma.contract.findMany).not.toHaveBeenCalled();
    expect(mocks.prisma.engineer.findMany).not.toHaveBeenCalled();
  });
});

describe("contract profitability", () => {
  it("applies the margin table per contract type and falls back to the default", () => {
    expect(marginForContractType("MAINTENANCE")).toBe(0.22);
    expect(marginForContractType("MAINTENANCE_AND_PARTS")).toBe(0.28);
    expect(marginForContractType("NOT_A_REAL_TYPE")).toBe(0.2);
  });

  it("derives the visit count from _count rather than loading visit rows", async () => {
    mocks.prisma.contract.findMany.mockResolvedValue([
      {
        id: "c1",
        contractNumber: "C-1",
        contractType: "RENTAL",
        value: 1000,
        status: "ACTIVE",
        customer: { name: "ÃƒËœÃ‚Â¹Ãƒâ„¢Ã¢â‚¬Â¦Ãƒâ„¢Ã…Â Ãƒâ„¢Ã¢â‚¬Å¾" },
        _count: { visits: 3 },
      },
    ]);

    const body = await (await contracts(reportRequest())).json();
    expect(body.rows).toEqual([
      {
        id: "c1",
        contractNumber: "C-1",
        customer: expect.any(String),
        company: null,
        contractType: "RENTAL",
        value: 1000,
        status: "ACTIVE",
        visitsCount: 3,
        estimatedProfit: 180,
        marginRate: 0.18,
        valueRecorded: true,
      },
    ]);
  });
});

describe("machines needing inspection", () => {
  it("de-duplicates a machine matched by both conditions", async () => {
    const machine = {
      id: "m1",
      serialNumber: "SN-1",
      currentStatus: "UNDER_INSPECTION",
      product: { name: "Ricoh" },
      customerLocation: { name: "ÃƒËœÃ‚Â§Ãƒâ„¢Ã¢â‚¬Å¾ÃƒËœÃ‚Â¥ÃƒËœÃ‚Â³Ãƒâ„¢Ã†â€™Ãƒâ„¢Ã¢â‚¬Â ÃƒËœÃ‚Â¯ÃƒËœÃ‚Â±Ãƒâ„¢Ã…Â ÃƒËœÃ‚Â©" },
    };
    mocks.prisma.machine.findMany.mockResolvedValue([machine, machine]);

    const body = await (await inspection(reportRequest())).json();
    expect(body.rows).toHaveLength(1);
    expect(body.rows[0].serialNumber).toBe("SN-1");
  });
});
