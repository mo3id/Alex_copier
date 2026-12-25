import { beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * دفعة اتعاد إرسالها مش دفعة تانية.
 *
 * A customer or supplier payment had no key to recognise a repeated request, so
 * a double click or a request the browser retried after a dropped connection
 * took the money twice: the debt moved twice and two treasury vouchers were
 * posted. Both routes now answer a repeated request with the payment they
 * already made.
 */
const mocks = vi.hoisted(() => ({
  requireAction: vi.fn(),
  requireAuth: vi.fn(),
  requirePageAccess: vi.fn(),
  db: {
    customer: { findUnique: vi.fn() },
    company: { findUnique: vi.fn() },
    supplier: { findUnique: vi.fn() },
    customerPayment: { findFirst: vi.fn(), create: vi.fn() },
    supplierPayment: { findFirst: vi.fn(), create: vi.fn() },
  },
}));

vi.mock("@/lib/auth-helpers", () => ({
  requireAction: mocks.requireAction,
  requireAuth: mocks.requireAuth,
  requirePageAccess: mocks.requirePageAccess,
}));

vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));

vi.mock("@/lib/audit", () => ({
  auditTransaction: async (run: (tx: unknown) => Promise<unknown>) => run(mocks.db),
}));

vi.mock("@/lib/treasury", () => ({
  distributeCustomerPaymentToOrders: vi.fn(),
  ensureDefaultTreasury: vi.fn(),
  postTreasuryTransaction: vi.fn(),
  TreasuryError: class TreasuryError extends Error {},
  validateTreasuryForCompany: vi.fn(),
}));

vi.mock("@/lib/accounting/journal", () => ({
  postJournalEntry: vi.fn(),
  resolveAccountId: vi.fn(),
  AccountingError: class AccountingError extends Error {},
}));

vi.mock("@/lib/engineer-scope", () => ({ ownEngineerId: vi.fn().mockResolvedValue(null) }));
vi.mock("@/lib/company-guard", () => ({ crossCompanyResponse: () => null }));

import { POST as postCustomerPayment } from "@/app/api/customers/[id]/payments/route";
import { POST as postSupplierPayment } from "@/app/api/suppliers/[id]/payments/route";

function request(body: Record<string, unknown>) {
  return new Request("http://localhost/api/payments", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

const params = (id: string) => ({ params: Promise.resolve({ id }) });

describe("a repeated payment request is the same payment", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAction.mockResolvedValue({ id: "acc-1", role: "ACCOUNTANT", companyId: null });
    mocks.requireAuth.mockResolvedValue({ id: "acc-1", role: "ACCOUNTANT" });
    mocks.db.company.findUnique.mockResolvedValue({ id: "c1", name: "شركة" });
    mocks.db.customer.findUnique.mockResolvedValue({ id: "cust-1", name: "عميل تيست", remainingDebt: 500 });
    mocks.db.supplier.findUnique.mockResolvedValue({ id: "sup-1", name: "مورد تيست", company: { id: "c1" } });
  });

  it("the customer route answers with the payment it already made", async () => {
    const existing = { id: "pay-1", amount: 100, clientRequestId: "custpay-abc" };
    mocks.db.customerPayment.findFirst.mockResolvedValue(existing);

    const res = await postCustomerPayment(
      request({
        amount: 100,
        companyId: "c1",
        treasuryId: "t1",
        paymentMethod: "CASH",
        clientRequestId: "custpay-abc",
      }),
      params("cust-1"),
    );

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual(existing);
    expect(mocks.db.customerPayment.findFirst).toHaveBeenCalledWith({
      where: { customerId: "cust-1", clientRequestId: "custpay-abc" },
    });
    // Nothing was written a second time.
    expect(mocks.db.customerPayment.create).not.toHaveBeenCalled();
  });

  it("the supplier route answers with the payment it already made", async () => {
    const existing = { id: "spay-1", amount: 250, clientRequestId: "suppay-xyz" };
    mocks.db.supplierPayment.findFirst.mockResolvedValue(existing);

    const res = await postSupplierPayment(
      request({ amount: 250, companyId: "c1", treasuryId: "t1", paymentMethod: "CASH", clientRequestId: "suppay-xyz" }),
      params("sup-1"),
    );

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual(existing);
    expect(mocks.db.supplierPayment.create).not.toHaveBeenCalled();
  });

  it("the migration adds the column and the unique index without touching a row", () => {
    const dir = path.join(process.cwd(), "prisma/migrations/20261226010000_payment_client_request_id");
    const sql = fs.readFileSync(path.join(dir, "migration.sql"), "utf8");
    expect(sql).toContain('ALTER TABLE "CustomerPayment" ADD COLUMN "clientRequestId" TEXT;');
    expect(sql).toContain('ALTER TABLE "SupplierPayment" ADD COLUMN "clientRequestId" TEXT;');
    expect(sql).toContain('CREATE UNIQUE INDEX "CustomerPayment_companyId_clientRequestId_key"');
    expect(sql).toContain('CREATE UNIQUE INDEX "SupplierPayment_companyId_clientRequestId_key"');
    // A migration that rewrites data is not this migration.
    expect(sql).not.toMatch(/\b(UPDATE|DELETE|INSERT)\b/);
  });

  it("both payment forms send the key", () => {
    const customers = fs.readFileSync(path.join(process.cwd(), "src/app/(dashboard)/customers/page.tsx"), "utf8");
    const supplier = fs.readFileSync(path.join(process.cwd(), "src/components/RecordSupplierPaymentModal.tsx"), "utf8");
    expect(customers).toContain("newClientRequestId(\"custpay\")");
    expect(customers).toContain("clientRequestId: requestId");
    expect(supplier).toContain("newClientRequestId(\"suppay\")");
    expect(supplier).toContain("clientRequestId: requestId");
  });
});
