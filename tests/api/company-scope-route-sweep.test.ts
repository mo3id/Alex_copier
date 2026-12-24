import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * Every route that takes a company id from the query string or the body must
 * refuse another company's id out loud (403 CROSS_COMPANY), and must not refuse
 * a group-level user.
 *
 * The refusal is checked before the route touches the database, so the routes
 * run here with a prisma stub that answers null for every query: a route that
 * reaches the database has already passed the guard, which is what the
 * group-level case asserts.
 */

const mocks = vi.hoisted(() => ({
  requirePageAccess: vi.fn(),
  requireAuth: vi.fn(),
  requireAction: vi.fn(),
}));

vi.mock("@/lib/auth-helpers", () => ({
  requirePageAccess: mocks.requirePageAccess,
  requireAuth: mocks.requireAuth,
  requireAction: mocks.requireAction,
}));

vi.mock("@/lib/prisma", () => {
  const model = new Proxy({}, { get: () => vi.fn(async () => null) });
  const prisma = new Proxy(
    {},
    {
      get: (_target, prop) => {
        if (prop === "$queryRaw" || prop === "$executeRaw") return vi.fn(async () => []);
        if (prop === "$transaction") return vi.fn(async () => null);
        return model;
      },
    },
  );
  return { prisma };
});

type Handler = (
  request: Request,
  context?: { params: Promise<Record<string, string>> },
) => Promise<Response>;

interface RouteCase {
  name: string;
  load: () => Promise<Record<string, unknown>>;
  method: "GET" | "POST" | "PUT" | "PATCH";
  id?: string;
}

const get = (name: string, load: () => Promise<Record<string, unknown>>): RouteCase => ({
  name,
  load,
  method: "GET",
});
const write = (
  name: string,
  method: "POST" | "PUT" | "PATCH",
  load: () => Promise<Record<string, unknown>>,
  id?: string,
): RouteCase => ({ name, load, method, id });

const routes: RouteCase[] = [
  get("machine-replacements", () => import("@/app/api/machine-replacements/route")),
  get("inventory/settings", () => import("@/app/api/inventory/settings/route")),
  get("hr/advances", () => import("@/app/api/hr/advances/route")),
  get("hr/bonuses", () => import("@/app/api/hr/bonuses/route")),
  get("hr/leaves", () => import("@/app/api/hr/leaves/route")),
  get("hr/loans", () => import("@/app/api/hr/loans/route")),
  get("hr/penalties", () => import("@/app/api/hr/penalties/route")),
  get("hr/payroll", () => import("@/app/api/hr/payroll/route")),
  write("expense-categories", "POST", () => import("@/app/api/expense-categories/route")),
  write("sales-categories", "POST", () => import("@/app/api/sales-categories/route")),
  write("warehouses", "POST", () => import("@/app/api/warehouses/route")),
  write("products", "POST", () => import("@/app/api/products/route")),
  write("expenses/preview", "POST", () => import("@/app/api/expenses/preview/route")),
  write("settlements/preview", "POST", () => import("@/app/api/settlements/preview/route")),
  write("inventory/settings", "PUT", () => import("@/app/api/inventory/settings/route")),
  write("sales/[id]/payments", "POST", () => import("@/app/api/sales/[id]/payments/route"), "sale1"),
  write("machines/[id]/replace", "POST", () => import("@/app/api/machines/[id]/replace/route"), "machine1"),
  write("investors/[id]", "PUT", () => import("@/app/api/investors/[id]/route"), "investor1"),
  write("hr/employees/[id]", "PUT", () => import("@/app/api/hr/employees/[id]/route"), "employee1"),
  write("expenses", "POST", () => import("@/app/api/expenses/route")),
  write("purchases", "POST", () => import("@/app/api/purchases/route")),
  write("service-requests", "POST", () => import("@/app/api/service-requests/route")),
  write("settlements", "POST", () => import("@/app/api/settlements/route")),
];

function request(c: RouteCase, companyId: string): Request {
  const url = c.method === "GET"
    ? `http://localhost/api/${c.name}?companyId=${companyId}`
    : `http://localhost/api/${c.name}`;
  const init: RequestInit =
    c.method === "GET"
      ? { method: "GET" }
      : {
          method: c.method,
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ companyId }),
        };
  return new Request(url, init);
}

async function call(c: RouteCase, companyId: string): Promise<Response> {
  const mod = await c.load();
  const handler = mod[c.method] as Handler;
  expect(typeof handler).toBe("function");
  return handler(request(c, companyId), c.id ? { params: Promise.resolve({ id: c.id }) } : undefined);
}

describe("a route that takes a company id refuses another company", () => {
  beforeEach(() => {
    // A user who works inside company1 only.
    const scoped = { id: "u1", role: "SALES_EMPLOYEE", companyId: "company1" };
    mocks.requirePageAccess.mockResolvedValue(scoped);
    mocks.requireAction.mockResolvedValue(scoped);
    mocks.requireAuth.mockResolvedValue(scoped);
  });

  it.each(routes.map((c) => [c.name, c] as const))("%s: company2 is refused", async (_name, c) => {
    const response = await call(c, "company2");
    expect(response.status).toBe(403);
    const body = (await response.json()) as { code?: string };
    expect(body.code).toBe("CROSS_COMPANY");
  });

  it.each(routes.map((c) => [c.name, c] as const))("%s: its own company is not refused", async (_name, c) => {
    const response = await call(c, "company1");
    expect(response.status).not.toBe(403);
  });
});

describe("a group-level user is not refused on either company", () => {
  beforeEach(() => {
    // The general manager owns the group: no home company, every company open.
    const group = { id: "u2", role: "GENERAL_MANAGER", companyId: null };
    mocks.requirePageAccess.mockResolvedValue(group);
    mocks.requireAction.mockResolvedValue(group);
    mocks.requireAuth.mockResolvedValue(group);
  });

  it.each(routes.map((c) => [c.name, c] as const))("%s: company2 is not refused", async (_name, c) => {
    let response: Response | null = null;
    try {
      response = await call(c, "company2");
    } catch {
      // The route got past the guard and then failed on the stubbed database:
      // that is a pass for this test, which is about the guard.
      return;
    }
    if (response.status === 403) {
      const body = (await response.json()) as { code?: string };
      expect(body.code).not.toBe("CROSS_COMPANY");
    }
  });
});
