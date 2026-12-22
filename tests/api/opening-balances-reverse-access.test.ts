import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const tx = {
    journalEntry: { findMany: vi.fn() },
    journalEntryItem: { findMany: vi.fn() },
    openingBalanceLine: { findMany: vi.fn() },
    stockMovement: { deleteMany: vi.fn() },
  };
  const prisma = {
    auditLog: { create: vi.fn() },
    customerLedger: { findMany: vi.fn() },
    customer: { findMany: vi.fn() },
    supplier: { findMany: vi.fn() },
    supplierLedger: { findMany: vi.fn() },
    warehouseInventory: { findMany: vi.fn() },
    treasury: { findMany: vi.fn() },
    journalEntry: { findMany: vi.fn(), count: vi.fn() },
    product: { findMany: vi.fn() },
    warehouse: { findMany: vi.fn() },
  };
  return {
    tx,
    actor: { id: "accountant-1", name: "عمرو المحاسب", role: "ACCOUNTANT", companyId: "company-a" },
    requireAction: vi.fn(),
    requireAuth: vi.fn(),
    auditTransaction: vi.fn(),
    postJournalEntry: vi.fn(),
    prisma,
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAction: mocks.requireAction,
  requireAuth: mocks.requireAuth,
}));
vi.mock("@/lib/audit", () => ({ auditTransaction: mocks.auditTransaction }));
vi.mock("@/lib/accounting/journal", () => ({
  postJournalEntry: mocks.postJournalEntry,
  AccountingError: class AccountingError extends Error {
    code: string;
    status?: number;

    constructor(message: string, code: string, status?: number) {
      super(message);
      this.code = code;
      this.status = status;
    }
  },
}));
vi.mock("@/lib/api-errors", () => ({
  authFailure: async () => new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 }),
}));

import { GET } from "@/app/api/opening-balances/route";
import { POST as reverseOpeningBalance } from "@/app/api/opening-balances/reverse/route";

const makePostRequest = (companyId: string) => new Request("http://localhost/api/opening-balances/reverse", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ companyId }),
});

const makeGetRequest = (companyId: string) => new Request(
  `http://localhost/api/opening-balances?companyId=${encodeURIComponent(companyId)}`,
);

describe("opening balances permission and data routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.actor.role = "ACCOUNTANT";
    mocks.actor.companyId = "company-a";
    mocks.requireAction.mockResolvedValue(mocks.actor);
    mocks.requireAuth.mockResolvedValue(null);
    mocks.auditTransaction.mockImplementation(async (work: (tx: typeof mocks.tx) => unknown) => work(mocks.tx));
    mocks.tx.journalEntry.findMany.mockResolvedValue([]);
    mocks.tx.journalEntryItem.findMany.mockResolvedValue([]);
    mocks.tx.openingBalanceLine.findMany.mockResolvedValue([]);
    mocks.tx.stockMovement.deleteMany.mockResolvedValue({ count: 0 });
    mocks.postJournalEntry.mockResolvedValue("reversal-1");
    mocks.prisma.auditLog.create.mockResolvedValue({ id: "audit-1" });
    mocks.prisma.customerLedger.findMany.mockResolvedValue([]);
    mocks.prisma.customer.findMany.mockResolvedValue([]);
    mocks.prisma.supplier.findMany.mockResolvedValue([]);
    mocks.prisma.supplierLedger.findMany.mockResolvedValue([]);
    mocks.prisma.warehouseInventory.findMany.mockResolvedValue([]);
    mocks.prisma.treasury.findMany.mockResolvedValue([]);
    mocks.prisma.journalEntry.findMany.mockResolvedValue([]);
    mocks.prisma.journalEntry.count.mockResolvedValue(0);
    mocks.prisma.product.findMany.mockResolvedValue([]);
    mocks.prisma.warehouse.findMany.mockResolvedValue([]);
  });

  it("serves the GET suggestions to an accountant across company scope", async () => {
    mocks.prisma.customerLedger.findMany.mockResolvedValueOnce([{ customerId: "customer-1", balance: 100 }]);
    mocks.prisma.customer.findMany.mockResolvedValueOnce([{
      id: "customer-1", name: "عميل تيست", code: "T-1", remainingDebt: 100,
    }]);
    mocks.prisma.supplier.findMany.mockResolvedValueOnce([{ id: "supplier-1", name: "مورد تيست" }]);
    mocks.prisma.supplierLedger.findMany.mockResolvedValueOnce([{ supplierId: "supplier-1", balance: 50 }]);
    mocks.prisma.warehouseInventory.findMany.mockResolvedValueOnce([{
      quantity: 2, warehouseId: "warehouse-1", productId: "product-1", product: { purchasePrice: 25 },
    }]);
    mocks.prisma.treasury.findMany.mockResolvedValueOnce([{
      id: "treasury-1", name: "خزينة تيست", currentBalance: 75,
    }]);
    mocks.prisma.journalEntry.findMany
      .mockResolvedValueOnce([{ id: "opening-1" }])
      .mockResolvedValueOnce([]);
    mocks.prisma.product.findMany.mockResolvedValueOnce([{
      id: "product-1", name: "صنف تيست", sku: "T-1", purchasePrice: 25,
    }]);
    mocks.prisma.warehouse.findMany.mockResolvedValueOnce([{ id: "warehouse-1", name: "مخزن تيست" }]);
    mocks.prisma.journalEntry.count.mockResolvedValueOnce(4);

    const response = await GET(makeGetRequest("company-b"));

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      companyId: "company-b",
      alreadyPosted: true,
      existingEntries: 4,
      suggested: {
        customersTotal: 100,
        suppliersCount: 1,
        suppliers: [{ id: "supplier-1", name: "مورد تيست", ledger: 50 }],
        stockValue: 50,
        treasuries: [{ id: "treasury-1", name: "خزينة تيست", balance: 75 }],
        customers: [{ id: "customer-1", name: "عميل تيست", balance: 100, ledger: 100 }],
        customersShown: 1,
      },
      products: [{ id: "product-1", name: "صنف تيست", sku: "T-1", purchasePrice: 25 }],
      warehouses: [{ id: "warehouse-1", name: "مخزن تيست" }],
      stockItems: [{ warehouseId: "warehouse-1", productId: "product-1", quantity: 2 }],
    });
    expect(mocks.prisma.customerLedger.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId: "company-b" } }));
    expect(mocks.prisma.treasury.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId: "company-b" } }));
    expect(mocks.prisma.product.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId: "company-b" } }));
  });

  it("does not serve another company's GET data to a company manager", async () => {
    mocks.actor.role = "COMPANY_MANAGER";
    const response = await GET(makeGetRequest("company-b"));

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.prisma.customerLedger.findMany).not.toHaveBeenCalled();
  });

  it("allows an accountant to reverse an opening entry in another company", async () => {
    mocks.tx.journalEntry.findMany
      .mockResolvedValueOnce([{ id: "opening-1", entryNumber: "OPEN-001" }])
      .mockResolvedValueOnce([]);

    const response = await reverseOpeningBalance(makePostRequest("company-b"));

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ ok: true, reversedEntryId: "opening-1" });
    expect(mocks.postJournalEntry).toHaveBeenCalledOnce();
    expect(mocks.prisma.auditLog.create).toHaveBeenCalledOnce();
  });

  it("continues to reject roles outside the manager and accountant set", async () => {
    mocks.actor.role = "EMPLOYEE";
    const response = await reverseOpeningBalance(makePostRequest("company-a"));

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "MANAGER_ONLY" });
    expect(mocks.auditTransaction).not.toHaveBeenCalled();
  });
});
