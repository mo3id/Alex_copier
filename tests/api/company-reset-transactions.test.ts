import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const countZero = vi.fn(async () => 0);
  const delZero = vi.fn(async () => ({ count: 0 }));
  const findEmpty = vi.fn(async () => []);
  const db: Record<string, any> = {
    company: { findUnique: vi.fn() },
    returnTransaction: { count: countZero, deleteMany: vi.fn() },
    settlement: { count: countZero, deleteMany: vi.fn() },
    expense: { count: countZero, deleteMany: vi.fn() },
    purchaseInvoice: { count: countZero, deleteMany: vi.fn() },
    purchaseOrder: { count: countZero, deleteMany: vi.fn() },
    salesOrder: { count: countZero, deleteMany: vi.fn() },
    journalEntry: { count: countZero, deleteMany: delZero },
    treasuryTransaction: { count: countZero, deleteMany: delZero },
    treasuryTransactionAudit: { deleteMany: delZero },
    customerPayment: { count: countZero, deleteMany: delZero },
    supplierPayment: { count: countZero, deleteMany: delZero },
    stockMovement: { count: countZero, deleteMany: delZero },
    warehouseInventory: { count: countZero, deleteMany: delZero },
    employeeAdvance: { count: countZero, findMany: findEmpty, deleteMany: delZero },
    employeeAdvanceSchedule: { deleteMany: delZero },
    employeeLoan: { count: countZero, deleteMany: delZero },
    employeeBonus: { deleteMany: delZero },
    employeePenalty: { deleteMany: delZero },
    payrollRun: { count: countZero, findMany: findEmpty, deleteMany: delZero },
    payrollItem: { count: countZero, deleteMany: delZero },
    interCompanyInvoice: { count: countZero, deleteMany: delZero },
    investorDistributionCycle: { count: countZero, findMany: findEmpty, deleteMany: delZero },
    investorDistribution: { deleteMany: delZero },
    workshopTransaction: { count: countZero, deleteMany: delZero },
    workshopDailyBook: { count: countZero, deleteMany: delZero },
    supplierLedger: { count: countZero, updateMany: delZero },
    customerLedger: { updateMany: delZero },
    customer: { count: countZero, updateMany: delZero },
    supplier: { count: countZero },
    employee: { count: countZero },
    product: { count: countZero },
    investor: { count: countZero },
    treasury: { count: countZero, updateMany: delZero },
    warehouse: { count: countZero },
    account: { count: countZero, updateMany: delZero },
    userCompanyAccess: { count: countZero },
    auditLog: { create: vi.fn(async () => ({ id: "audit-1" })) },
    $transaction: vi.fn(),
  };
  return { requireRole: vi.fn(), requireAuth: vi.fn(), db };
});

vi.mock("@/lib/auth-helpers", () => ({
  requireRole: mocks.requireRole,
  requireAuth: mocks.requireAuth,
}));
vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));

import { POST } from "@/app/api/companies/[id]/reset-transactions/route";

const COMPANY = "اليكس كوبير";

/**
 * A request echoing the company name, which is what the endpoint now demands.
 * No default parameter: passing `undefined` explicitly has to produce a body
 * with no `confirm`, not fall back to the company name.
 */
const req = (payload: unknown = { confirm: COMPANY }) =>
  new Request("http://localhost/api/companies/c1/reset-transactions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

/** Shorthand for the common case: the name typed correctly. */
const confirmed = () => req();

const params = { params: Promise.resolve({ id: "c1" }) };

describe("POST /api/companies/[id]/reset-transactions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("ENABLE_COMPANY_RESET", "");
    mocks.requireRole.mockResolvedValue({ id: "u1", role: "GENERAL_MANAGER" });
    mocks.db.company.findUnique.mockResolvedValue({ id: "c1", name: COMPANY });
    mocks.db.$transaction.mockImplementation(async (cb: (tx: typeof mocks.db) => Promise<unknown>) =>
      cb(mocks.db),
    );
    mocks.db.salesOrder.count = vi.fn(async () => 7);
    mocks.db.purchaseOrder.count = vi.fn(async () => 6);
    mocks.db.purchaseInvoice.count = vi.fn(async () => 5);
    mocks.db.settlement.count = vi.fn(async () => 3);
    mocks.db.expense.count = vi.fn(async () => 4);
    mocks.db.returnTransaction.count = vi.fn(async () => 2);
    mocks.db.returnTransaction.deleteMany.mockResolvedValue({ count: 2 });
    mocks.db.settlement.deleteMany.mockResolvedValue({ count: 3 });
    mocks.db.expense.deleteMany.mockResolvedValue({ count: 4 });
    mocks.db.purchaseInvoice.deleteMany.mockResolvedValue({ count: 5 });
    mocks.db.purchaseOrder.deleteMany.mockResolvedValue({ count: 6 });
    mocks.db.salesOrder.deleteMany.mockResolvedValue({ count: 7 });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  /**
   * The deployment-wide opt-in was replaced by a per-action confirmation: the
   * endpoint used to answer 404 in production, which left the companies page
   * showing "edit your server settings" to the only person allowed to use it.
   * The protection against a misclick now comes from having to type the
   * company name, which is tested below.
   */
  describe("confirmation", () => {
    it("refuses a request with no confirmation and touches nothing", async () => {
      const res = await POST(req({}), params);

      expect(res.status).toBe(400);
      expect((await res.json()).code).toBe("CONFIRMATION_REQUIRED");
      expect(mocks.db.$transaction).not.toHaveBeenCalled();
    });

    it("never echoes the expected name back to the caller", async () => {
      // The confirmation is only a guard if the server does not hand over the
      // answer: a caller that never rendered the page could read it here and
      // replay it. The UI compares locally, so it loses nothing.
      const res = await POST(req({ confirm: "wrong" }), params);
      const body = JSON.stringify(await res.json());

      expect(body).not.toContain(COMPANY);
    });

    it("refuses a confirmation that is not the company name", async () => {
      for (const wrong of ["", "  ", "اليكس", "اليكس كو", "اليكس كوبيير", "alix"]) {
        const res = await POST(req({ confirm: wrong }), params);
        expect(res.status, `"${wrong}" should not confirm`).toBe(400);
      }
      expect(mocks.db.$transaction).not.toHaveBeenCalled();
    });

    it("ignores surrounding whitespace, so a pasted name still works", async () => {
      const res = await POST(req({ confirm: `  ${COMPANY}  ` }), params);
      expect(res.status).toBe(200);
      expect(mocks.db.$transaction).toHaveBeenCalled();
    });

    it("runs in production without any environment opt-in", async () => {
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("ENABLE_COMPANY_RESET", "");

      const res = await POST(confirmed(), params);

      expect(res.status).toBe(200);
      expect(mocks.db.$transaction).toHaveBeenCalled();
    });
  });

  describe("deployment lock-out", () => {
    it("returns 404 without touching the database", async () => {
      vi.stubEnv("ENABLE_COMPANY_RESET", "0");

      const res = await POST(confirmed(), params);

      expect(res.status).toBe(404);
      expect((await res.json()).code).toBe("DISABLED");
      expect(mocks.db.company.findUnique).not.toHaveBeenCalled();
      expect(mocks.db.$transaction).not.toHaveBeenCalled();
    });
  });

  it("rejects non-general-managers with 403 before anything is deleted", async () => {
    mocks.requireRole.mockResolvedValue(null);
    mocks.requireAuth.mockResolvedValue({ id: "u1", role: "ACCOUNTANT" });

    const res = await POST(confirmed(), params);
    expect(res.status).toBe(403);
    expect(mocks.db.$transaction).not.toHaveBeenCalled();
  });

  it("returns 404 when the company does not exist", async () => {
    mocks.db.company.findUnique.mockResolvedValue(null);

    const res = await POST(confirmed(), params);
    expect(res.status).toBe(404);
    expect(mocks.db.$transaction).not.toHaveBeenCalled();
  });

  it("deletes only that company's transactions and returns counts", async () => {
    const res = await POST(confirmed(), params);
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body.ok).toBe(true);
    expect(body.company).toEqual({ id: "c1", name: COMPANY });
    expect(body.counts.before).toMatchObject({
      salesOrders: 7,
      purchaseOrders: 6,
      purchaseInvoices: 5,
      settlements: 3,
      expenses: 4,
      returns: 2,
    });

    // Every delete is scoped to the company.
    for (const model of [
      "returnTransaction",
      "settlement",
      "expense",
      "purchaseInvoice",
      "purchaseOrder",
      "salesOrder",
    ] as const) {
      expect(mocks.db[model].deleteMany).toHaveBeenCalledWith({ where: { companyId: "c1" } });
    }
  });

  it("deletes returns before sales orders and invoices before purchase orders", async () => {
    const order: string[] = [];
    mocks.db.returnTransaction.deleteMany.mockImplementation(() => {
      order.push("returns");
      return Promise.resolve({ count: 0 });
    });
    mocks.db.purchaseInvoice.deleteMany.mockImplementation(() => {
      order.push("invoices");
      return Promise.resolve({ count: 0 });
    });
    mocks.db.purchaseOrder.deleteMany.mockImplementation(() => {
      order.push("purchases");
      return Promise.resolve({ count: 0 });
    });
    mocks.db.salesOrder.deleteMany.mockImplementation(() => {
      order.push("sales");
      return Promise.resolve({ count: 0 });
    });

    await POST(confirmed(), params);

    expect(order.indexOf("returns")).toBeLessThan(order.indexOf("sales"));
    expect(order.indexOf("invoices")).toBeLessThan(order.indexOf("purchases"));
  });

  it("maps database failures to a 500 error", async () => {
    mocks.db.$transaction.mockRejectedValue(new Error("connection refused"));

    const res = await POST(confirmed(), params);
    expect(res.status).toBe(500);
  });
});
