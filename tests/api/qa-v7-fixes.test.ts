import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  requireActionMock,
  requireAuthMock,
  requirePageAccessMock,
  prismaMock,
  txMock,
} = vi.hoisted(() => {
  const tx = {
    engineer: { findUnique: vi.fn(), update: vi.fn(), delete: vi.fn() },
    visit: { count: vi.fn() },
    serviceRequest: { count: vi.fn() },
    session: { deleteMany: vi.fn() },
    user: { update: vi.fn(), delete: vi.fn() },
    settlement: { count: vi.fn() },
    expense: { count: vi.fn() },
    approvalLog: { count: vi.fn() },
    employee: { count: vi.fn() },
    userCompanyAccess: { deleteMany: vi.fn() },
    notification: { deleteMany: vi.fn() },
    customerLedger: { deleteMany: vi.fn() },
    company: { delete: vi.fn() },
    treasuryTransaction: { updateMany: vi.fn() },
    customerLocation: { deleteMany: vi.fn() },
    customerPayment: { deleteMany: vi.fn() },
    customer: { delete: vi.fn() },
  };
  const prisma = {
    $transaction: vi.fn(async (cb: (t: typeof tx) => Promise<unknown>) => cb(tx)),
    company: { findUnique: vi.fn() },
    user: { count: vi.fn() },
    product: { count: vi.fn() },
    warehouse: { findUnique: vi.fn(), count: vi.fn(), delete: vi.fn() },
    warehouseInventory: { count: vi.fn() },
    stockMovement: { count: vi.fn() },
    machine: { count: vi.fn(), findMany: vi.fn() },
    customerLedger: { count: vi.fn() },
    expense: { count: vi.fn() },
    salesOrder: { count: vi.fn() },
    purchaseOrder: { count: vi.fn() },
    treasuryTransaction: { count: vi.fn(), findMany: vi.fn() },
    treasury: { count: vi.fn() },
    contract: { count: vi.fn() },
    returnTransaction: { count: vi.fn() },
    settlement: { count: vi.fn() },
    investor: { count: vi.fn() },
    customer: { findUnique: vi.fn(), count: vi.fn(), update: vi.fn() },
    // The delete path asks whether any payment still points at this customer
    // before it unlinks the vouchers.
    customerPayment: { findMany: vi.fn(async () => []), count: vi.fn(async () => 0) },
    serviceRequest: { count: vi.fn() },
  };
  return {
    requireActionMock: vi.fn(),
    requireAuthMock: vi.fn(),
    requirePageAccessMock: vi.fn(),
    prismaMock: prisma,
    txMock: tx,
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAction: requireActionMock,
  requireAuth: requireAuthMock,
  requirePageAccess: requirePageAccessMock,
}));

import { DELETE as deleteEngineer } from "@/app/api/engineers/[id]/route";
import { DELETE as deleteCompany } from "@/app/api/companies/[id]/route";
import { GET as getMachines } from "@/app/api/machines/route";
import { DELETE as deleteCustomer } from "@/app/api/customers/[id]/route";
import { DELETE as deleteWarehouse } from "@/app/api/warehouses/[id]/route";

describe("QA v7 fixes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireActionMock.mockResolvedValue({ id: "gm_1", role: "GENERAL_MANAGER", companyId: null });
    requireAuthMock.mockResolvedValue({ id: "gm_1", role: "GENERAL_MANAGER", companyId: null });
    requirePageAccessMock.mockResolvedValue({ id: "gm_1", role: "GENERAL_MANAGER", companyId: null });
  });

  it("Bug 1: deleting an unreferenced engineer also deletes their ENGINEER login user", async () => {
    txMock.engineer.findUnique.mockResolvedValue({
      id: "eng_1",
      userId: "user_eng_1",
      user: { id: "user_eng_1", role: "ENGINEER" },
    });
    txMock.visit.count.mockResolvedValue(0);
    txMock.serviceRequest.count.mockResolvedValue(0);
    txMock.settlement.count.mockResolvedValue(0);
    txMock.expense.count.mockResolvedValue(0);
    txMock.approvalLog.count.mockResolvedValue(0);
    txMock.employee.count.mockResolvedValue(0);

    const res = await deleteEngineer(new Request("http://localhost/api/engineers/eng_1"), {
      params: Promise.resolve({ id: "eng_1" }),
    });
    expect(res.status).toBe(200);
    expect(txMock.engineer.delete).toHaveBeenCalledWith({ where: { id: "eng_1" } });
    expect(txMock.session.deleteMany).toHaveBeenCalledWith({ where: { userId: "user_eng_1" } });
    expect(txMock.user.delete).toHaveBeenCalledWith({ where: { id: "user_eng_1" } });
  });

  it("Bug 2: deleting a company with only customerLedger succeeds and cleans up ledger rows", async () => {
    prismaMock.company.findUnique.mockResolvedValue({ id: "c_test", name: "Test Co" });
    prismaMock.user.count.mockResolvedValue(0);
    prismaMock.product.count.mockResolvedValue(0);
    prismaMock.warehouse.count.mockResolvedValue(0);
    prismaMock.machine.count.mockResolvedValue(0);
    prismaMock.customerLedger.count.mockResolvedValue(2);
    prismaMock.expense.count.mockResolvedValue(0);
    prismaMock.salesOrder.count.mockResolvedValue(0);
    prismaMock.purchaseOrder.count.mockResolvedValue(0);
    prismaMock.treasuryTransaction.count.mockResolvedValue(0);
    prismaMock.treasury.count.mockResolvedValue(0);
    prismaMock.contract.count.mockResolvedValue(0);
    prismaMock.returnTransaction.count.mockResolvedValue(0);
    prismaMock.settlement.count.mockResolvedValue(0);
    prismaMock.investor.count.mockResolvedValue(0);

    const res = await deleteCompany(new Request("http://localhost/api/companies/c_test"), {
      params: Promise.resolve({ id: "c_test" }),
    });
    expect(res.status).toBe(200);
    expect(txMock.customerLedger.deleteMany).toHaveBeenCalledWith({ where: { companyId: "c_test" } });
    expect(txMock.company.delete).toHaveBeenCalledWith({ where: { id: "c_test" } });
  });

  it("Bug 2: deleting a company with blockers returns structured blocker counts", async () => {
    prismaMock.company.findUnique.mockResolvedValue({ id: "c_real", name: "Real Co" });
    prismaMock.user.count.mockResolvedValue(3);
    prismaMock.product.count.mockResolvedValue(0);
    prismaMock.warehouse.count.mockResolvedValue(0);
    prismaMock.machine.count.mockResolvedValue(0);
    prismaMock.customerLedger.count.mockResolvedValue(1);
    prismaMock.expense.count.mockResolvedValue(0);
    prismaMock.salesOrder.count.mockResolvedValue(0);
    prismaMock.purchaseOrder.count.mockResolvedValue(0);
    prismaMock.treasuryTransaction.count.mockResolvedValue(0);
    prismaMock.treasury.count.mockResolvedValue(0);
    prismaMock.contract.count.mockResolvedValue(0);
    prismaMock.returnTransaction.count.mockResolvedValue(0);
    prismaMock.settlement.count.mockResolvedValue(0);
    prismaMock.investor.count.mockResolvedValue(0);

    const res = await deleteCompany(new Request("http://localhost/api/companies/c_real"), {
      params: Promise.resolve({ id: "c_real" }),
    });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.code).toBe("COMPANY_IN_USE");
    expect(body.blockers.users).toBe(3);
    expect(body.blockers.customerLedger).toBe(1);
  });

  it("Bug 6: company-scoped sales employee does not see all unlinked productId=null machines", async () => {
    requirePageAccessMock.mockResolvedValue({
      id: "sales_1",
      role: "SALES_EMPLOYEE",
      companyId: "company1",
    });
    prismaMock.machine.findMany.mockResolvedValue([]);
    prismaMock.machine.count.mockResolvedValue(0);

    const res = await getMachines(new Request("http://localhost/api/machines?fields=id,serialNumber,model&limit=10"));
    expect(res.status).toBe(200);
    expect(prismaMock.machine.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          OR: [
            { companyId: "company1" },
            {
              AND: [
                { companyId: null },
                {
                  OR: [
                    { product: { companyId: "company1" } },
                    { contracts: { some: { contract: { companyId: "company1" } } } },
                    { currentOwner: { ledgers: { some: { companyId: "company1" } } } },
                  ],
                },
              ],
            },
          ],
        },
      }),
    );
  });

  it("Bug 7: deleting a customer with a POSTED original voucher and its reversal unlinks vouchers and deletes customer", async () => {
    prismaMock.customer.findUnique.mockResolvedValue({ id: "cust_1", remainingDebt: 0 });
    prismaMock.machine.count.mockResolvedValue(0);
    prismaMock.serviceRequest.count.mockResolvedValue(0);
    prismaMock.contract.count.mockResolvedValue(0);
    prismaMock.salesOrder.count.mockResolvedValue(0);
    prismaMock.settlement.count.mockResolvedValue(0);
    prismaMock.treasuryTransaction.findMany.mockResolvedValue([
      { id: "tx_1", status: "POSTED", reversedTransactionId: null, amount: 150 },
      { id: "tx_2", status: "POSTED", reversedTransactionId: "tx_1", amount: 150 },
    ]);

    const res = await deleteCustomer(new Request("http://localhost/api/customers/cust_1"), {
      params: Promise.resolve({ id: "cust_1" }),
    });
    expect(res.status).toBe(200);
    expect(txMock.treasuryTransaction.updateMany).toHaveBeenCalledWith({
      where: { customerId: "cust_1" },
      data: { customerId: null },
    });
    expect(txMock.customer.delete).toHaveBeenCalledWith({ where: { id: "cust_1" } });
  });

  it("Bug 7: deleting a customer with an unreversed live voucher archives it instead of refusing", async () => {
    prismaMock.customer.findUnique.mockResolvedValue({ id: "cust_2", remainingDebt: 0 });
    prismaMock.machine.count.mockResolvedValue(0);
    prismaMock.serviceRequest.count.mockResolvedValue(0);
    prismaMock.contract.count.mockResolvedValue(0);
    prismaMock.salesOrder.count.mockResolvedValue(0);
    prismaMock.settlement.count.mockResolvedValue(0);
    prismaMock.treasuryTransaction.findMany.mockResolvedValue([
      { id: "tx_1", status: "POSTED", reversedTransactionId: null, amount: 250 },
    ]);

    prismaMock.customer.update.mockResolvedValue({ id: "cust_2", isActive: false });

    const res = await deleteCustomer(new Request("http://localhost/api/customers/cust_2"), {
      params: Promise.resolve({ id: "cust_2" }),
    });
    // Live records keep the row: it is archived so the name is free again and
    // the history stays readable, rather than refused with a dead-end message.
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.code).toBe("CUSTOMER_ARCHIVED");
    expect(body.archived).toBe(true);
    expect(prismaMock.customer.update).toHaveBeenCalledWith({
      where: { id: "cust_2" },
      data: { isActive: false },
    });
    // The message names the record that kept it alive.
    expect(body.message).toContain("سند");
  });

  it("Bug 9: warehouse delete distinguishes inventory items vs stock movements", async () => {
    prismaMock.warehouse.findUnique.mockResolvedValue({ id: "wh_1", name: "مخزن 1" });
    prismaMock.warehouseInventory.count.mockResolvedValue(2);
    prismaMock.stockMovement.count.mockResolvedValue(0);

    const res = await deleteWarehouse(new Request("http://localhost/api/warehouses/wh_1"), {
      params: Promise.resolve({ id: "wh_1" }),
    });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toContain("مخزون (2 صنف)");
    expect(body.error).not.toContain("حركات");
  });
});

// These routes cache their reference lists through next/cache. In a unit test
// the cache is a pass-through, so the route reads the mocked database exactly
// as it did before, and the invalidation is a no-op call.
vi.mock("next/cache", () => ({
  unstable_cache: (load: unknown) => load,
  revalidateTag: vi.fn(),
}));
