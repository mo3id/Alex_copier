import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({ requirePageAccess: vi.fn(), requireAuth: vi.fn() }));

vi.mock("@/lib/auth-helpers", () => ({
  requirePageAccess: mocks.requirePageAccess,
  requireAuth: mocks.requireAuth,
}));
vi.mock("@/lib/reports", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/reports")>();
  return {
    ...actual,
    loadContractProfitability: vi.fn(async () => []),
    loadMachinesNeedingInspection: vi.fn(async () => []),
    loadInvestorDistribution: vi.fn(async () => []),
    loadNegativeStock: vi.fn(async () => []),
    loadCustomerSatisfaction: vi.fn(async () => ({})),
    loadSparePartMatrix: vi.fn(async () => []),
    loadStockWithoutValue: vi.fn(async () => []),
    loadExpiringWarranties: vi.fn(async () => []),
  };
});

const routes: Array<[string, () => Promise<{ GET: (r: Request) => Promise<Response> }>]> = [
  ["contracts", () => import("@/app/api/reports/contracts/route")],
  ["inspection", () => import("@/app/api/reports/inspection/route")],
  ["investors", () => import("@/app/api/reports/investors/route")],
  ["negative-stock", () => import("@/app/api/reports/negative-stock/route")],
  ["satisfaction", () => import("@/app/api/reports/satisfaction/route")],
  ["spare-parts", () => import("@/app/api/reports/spare-parts/route")],
  ["stock-without-value", () => import("@/app/api/reports/stock-without-value/route")],
  ["warranties", () => import("@/app/api/reports/warranties/route")],
];

describe("a report refuses another company's id", () => {
  beforeEach(() => {
    mocks.requireAuth.mockResolvedValue({ id: "u1" });
    // A reader tied to company1 who may read the reports page.
    mocks.requirePageAccess.mockResolvedValue({ id: "u1", role: "SALES_EMPLOYEE", companyId: "company1" });
  });

  it.each(routes)("%s: company2 is refused", async (_name, load) => {
    const { GET } = await load();
    const response = await GET(new Request("http://localhost/api/reports/x?companyId=company2"));
    expect(response.status).toBe(403);
    const body = (await response.json()) as { code?: string };
    expect(body.code).toBe("CROSS_COMPANY");
  });

  it.each(routes)("%s: its own company is answered", async (_name, load) => {
    const { GET } = await load();
    const response = await GET(new Request("http://localhost/api/reports/x?companyId=company1"));
    expect(response.status).toBe(200);
  });
});
