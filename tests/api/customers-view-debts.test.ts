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

// The route now checks the debt permission against the permissions the page
// guard already resolved, instead of paying for a second requireAction call.
const perms = (viewDebts: boolean) => ({
  roleId: "role-sales",
  roleKey: "SALES_EMPLOYEE",
  isSystem: false,
  pages: new Set(["customers"]),
  actions: new Set(viewDebts ? ["customers:view", "customers:viewDebts"] : ["customers:view"]),
  fromDatabase: true,
});

const salesEmployee = { id: "u_sales", role: "SALES_EMPLOYEE", companyId: "co1", permissions: perms(true) };

const customerWithDebt = {
  id: "c1",
  name: "خالد",
  phone: "0100",
  totalDebt: 500,
  remainingDebt: 300,
  creditLimit: 1000,
  statementToken: "tok",
  statementTokenExpiresAt: null,
  locations: [],
  ledgers: [],
  engineer: null,
  payments: [],
};

describe("customers list — view-debts permission", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAuth.mockResolvedValue(salesEmployee);
    mocks.requirePageAccess.mockResolvedValue(salesEmployee);
    mocks.prisma.customer.findMany.mockResolvedValue([customerWithDebt]);
  });

  it("returns the debt fields when the role may view debts", async () => {
    mocks.requirePageAccess.mockResolvedValue({ ...salesEmployee, permissions: perms(true) });
    const res = await GET();
    const rows = (await res.json()) as Array<Record<string, unknown>>;
    expect(res.status).toBe(200);
    expect(rows[0].remainingDebt).toBe(300);
    expect(rows[0].totalDebt).toBe(500);
    expect(rows[0].creditLimit).toBe(1000);
  });

  it("leaves the debt fields out of the payload when the role may not view debts", async () => {
    // The page guard says yes, the permission set says no — exactly the case the
    // new permission exists for.
    mocks.requirePageAccess.mockResolvedValue({ ...salesEmployee, permissions: perms(false) });
    const res = await GET();
    const rows = (await res.json()) as Array<Record<string, unknown>>;
    expect(res.status).toBe(200);
    expect(rows[0].name).toBe("خالد");
    expect("remainingDebt" in rows[0]).toBe(false);
    expect("totalDebt" in rows[0]).toBe(false);
    expect("creditLimit" in rows[0]).toBe(false);
  });

  it("keeps the statement token out of the payload either way", async () => {
    mocks.requireAction.mockResolvedValue(salesEmployee);
    const res = await GET();
    const rows = (await res.json()) as Array<Record<string, unknown>>;
    expect("statementToken" in rows[0]).toBe(false);
  });
});
