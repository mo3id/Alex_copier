import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  prisma: {
    customer: { findMany: vi.fn() },
  },
  requireAuth: vi.fn(),
  requirePageAccess: vi.fn(),
  requireAction: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: mocks.requireAuth,
  requirePageAccess: mocks.requirePageAccess,
  requireAction: mocks.requireAction,
}));

import { GET } from "@/app/api/customers/route";

const actor = { id: "u_sales", role: "SALES_EMPLOYEE", companyId: "co1" };

const row = {
  id: "c1",
  name: "خالد",
  phone: "0100",
  totalDebt: 500,
  remainingDebt: 300,
  creditLimit: 1000,
  locations: [],
  engineer: null,
};

describe("customers list — light payload", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAuth.mockResolvedValue(actor);
    mocks.requirePageAccess.mockResolvedValue(actor);
    mocks.requireAction.mockResolvedValue(actor);
    mocks.prisma.customer.findMany.mockResolvedValue([row]);
  });

  it("does not pull ledgers or payments for the list by default", async () => {
    const res = await GET();
    const rows = (await res.json()) as Array<Record<string, unknown>>;
    expect(res.status).toBe(200);
    const include = mocks.prisma.customer.findMany.mock.calls[0][0].include;
    // The company link is still needed for the company tabs, but as one column
    // rather than the whole ledger row.
    expect(include.ledgers).toEqual({ select: { companyId: true } });
    expect(include.payments).toBeUndefined();
    expect(rows[0].name).toBe("خالد");
    expect("ledgers" in rows[0]).toBe(false);
    expect("payments" in rows[0]).toBe(false);
    expect(Array.isArray(rows[0].companyIds)).toBe(true);
  });

  it("returns them when a screen asks for them explicitly", async () => {
    const res = await GET(new Request("http://localhost/api/customers?include=ledgers,payments"));
    const include = mocks.prisma.customer.findMany.mock.calls[0][0].include;
    expect(include.ledgers).toBe(true);
    expect(include.payments).toEqual({ orderBy: { paymentDate: "desc" }, take: 1 });
    expect(res.status).toBe(200);
  });

  it("accepts include=all as shorthand", async () => {
    await GET(new Request("http://localhost/api/customers?include=all"));
    const include = mocks.prisma.customer.findMany.mock.calls[0][0].include;
    expect(include.ledgers).toBe(true);
    expect(include.payments).toBeTruthy();
  });

  it("keeps the id,name dropdown shape free of ledgers and payments while returning companyIds", async () => {
    mocks.prisma.customer.findMany.mockResolvedValue([
      { id: "c1", name: "خالد", ledgers: [{ companyId: "cmp_1" }] },
    ]);
    const res = await GET(new Request("http://localhost/api/customers?fields=id,name"));
    const rows = (await res.json()) as Array<Record<string, unknown>>;
    expect(res.status).toBe(200);
    expect(rows).toEqual([{ id: "c1", name: "خالد", companyIds: ["cmp_1"] }]);
    expect(rows[0]).not.toHaveProperty("ledgers");
    expect(rows[0]).not.toHaveProperty("payments");
  });
});
