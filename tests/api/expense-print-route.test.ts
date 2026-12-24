import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * /print/expense/<id> answered 404 on two releases because the API route it
 * forwards to did not exist. The page and the link were fine; the sheet was
 * missing. This pins the sheet: it renders, it refuses another company, and it
 * says «not found» for a record that is gone.
 */
const mocks = vi.hoisted(() => ({
  actor: vi.fn(),
  auth: vi.fn(),
  db: { expense: { findUnique: vi.fn() } } as Record<string, any>,
}));

vi.mock("@/lib/auth-helpers", () => ({
  requirePageAccess: mocks.actor,
  requireAuth: mocks.auth,
}));
vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));

import { GET } from "@/app/api/expenses/[id]/print/route";

const params = (id: string) => ({ params: Promise.resolve({ id }) });
const req = (query = "") => new Request(`http://localhost/api/expenses/e1/print${query}`);

const expense = {
  id: "e1",
  companyId: "co1",
  category: "كهرباء",
  description: "فاتورة كهرباء المخزن",
  amount: 1250.5,
  date: new Date("2026-12-20T09:00:00Z"),
  treasury: { name: "خزنة الشركة" },
  company: { id: "co1", name: "Alex Copier", nameAr: "أليكس كوبير", address: null, phone: null, taxNumber: null, logoUrl: null },
  payer: { name: "المحاسب" },
  expenseCategory: { name: "كهرباء" },
};

describe("GET /api/expenses/[id]/print", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.actor.mockResolvedValue({ id: "u1", role: "ACCOUNTANT", companyId: "co1" });
    mocks.db.expense.findUnique.mockResolvedValue(expense);
  });

  it("renders the expense as a printable sheet", async () => {
    const res = await GET(req(), params("e1"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    const html = await res.text();
    expect(html).toContain("1,250.50");
    expect(html).toContain("كهرباء");
  });

  it("answers 404 for a record that is gone", async () => {
    mocks.db.expense.findUnique.mockResolvedValue(null);
    const res = await GET(req(), params("gone"));
    expect(res.status).toBe(404);
    expect((await res.json()).code).toBe("NOT_FOUND");
  });

  it("refuses another company's expense", async () => {
    mocks.actor.mockResolvedValue({ id: "u1", role: "SALES_EMPLOYEE", companyId: "co2" });
    const res = await GET(req(), params("e1"));
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("CROSS_COMPANY");
  });
});
