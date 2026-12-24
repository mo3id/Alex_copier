import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@/lib/document-number", () => ({ nextDocumentNumber: async () => "PO-2026-000001" }));

const mocks = vi.hoisted(() => {
  const db = {
    purchaseOrder: { create: vi.fn(), update: vi.fn(), findUnique: vi.fn() },
    company: { findUnique: vi.fn() },
    supplier: { findUnique: vi.fn() },
    product: { count: vi.fn(), update: vi.fn() },
    warehouse: { findFirst: vi.fn(), create: vi.fn() },
    warehouseInventory: { findUnique: vi.fn(), findMany: vi.fn(), upsert: vi.fn(), update: vi.fn(), create: vi.fn() },
    stockMovement: { create: vi.fn(), findMany: vi.fn(), deleteMany: vi.fn() },
    supplierPayment: {
      findUnique: vi.fn(),
      aggregate: vi.fn(async () => ({ _sum: { amount: 0 } })),
      create: vi.fn(async () => ({ id: "sp1" })),
      update: vi.fn(),
      delete: vi.fn(),
      deleteMany: vi.fn(),
    },
    account: {
      findFirst: vi.fn(async ({ where }: any) => ({
        id: `acc-${where?.code ?? where?.id ?? "1200"}`,
        code: String(where?.code ?? "1200"),
      })),
    },
    accountingRoleMap: { findUnique: vi.fn(async () => null) },
    auditLog: { create: vi.fn(async () => ({ id: "audit-1" })) },
    journalEntry: { create: vi.fn(), deleteMany: vi.fn(), findMany: vi.fn(async () => []), count: vi.fn(async () => 0) },
    treasury: {
      findFirst: vi.fn(async () => ({ id: "t1", companyId: null, isActive: true, currency: "EGP", currentBalance: 1000000, allowNegative: true, type: "CASH" })),
      findUnique: vi.fn(async () => ({ id: "t1", companyId: null, isActive: true, currency: "EGP", currentBalance: 1000000, allowNegative: true, type: "CASH" })),
      update: vi.fn(async () => ({ currentBalance: 0 })),
      upsert: vi.fn(),
    },
    treasuryTransaction: { findMany: vi.fn(async () => []), findUnique: vi.fn(async () => null), findFirst: vi.fn(async () => null), create: vi.fn(async () => ({ id: "tx1" })) },
    $transaction: vi.fn(),
  };
  return { db, requireAuth: vi.fn(), requirePageAccess: vi.fn() };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: mocks.requireAuth,
  requirePageAccess: mocks.requirePageAccess,
  requireAction: (page: string) => mocks.requirePageAccess(page),
  requireAnyAction: (page: string) => mocks.requirePageAccess(page),
}));

import { POST } from "@/app/api/purchases/route";
import { PUT } from "@/app/api/purchases/[id]/route";

const gm = { id: "u1", role: "GENERAL_MANAGER" };
const jsonReq = (url: string, method: string, body: object) =>
  new Request(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

const draftBody = (supplierId: string) => ({
  companyId: "c1",
  supplierId,
  status: "DRAFT",
  orderDate: "2026-10-03",
  items: [{ productId: "p1", quantity: 1, unitPrice: 100 }],
});

describe("purchase orders keep the supplier inside the order's company", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requirePageAccess.mockResolvedValue(gm);
    mocks.db.$transaction.mockImplementation(async (cb: (tx: typeof mocks.db) => Promise<unknown>) => cb(mocks.db));
    mocks.db.product.count.mockReset().mockResolvedValue(1);
    mocks.db.product.count.mockResolvedValueOnce(1).mockResolvedValueOnce(0);
    mocks.db.company.findUnique.mockResolvedValue({ id: "c1" });
    mocks.db.warehouse.findFirst.mockResolvedValue({ id: "w1", companyId: "c1", isMain: true });
    mocks.db.warehouseInventory.findMany.mockResolvedValue([]);
    mocks.db.warehouseInventory.findUnique.mockResolvedValue(null);
    mocks.db.supplierPayment.findUnique.mockResolvedValue(null);
    mocks.db.purchaseOrder.create.mockResolvedValue({
      id: "po1",
      status: "DRAFT",
      companyId: "c1",
      items: [{ productId: "p1", quantity: 1 }],
    });
    mocks.db.purchaseOrder.findUnique.mockResolvedValue({
      id: "po1",
      status: "DRAFT",
      companyId: "c1",
      supplierId: "s1",
      items: [{ productId: "p1", quantity: 1 }],
    });
  });

  it("rejects a supplier that belongs to another company", async () => {
    mocks.db.supplier.findUnique.mockResolvedValue({ id: "s2", companyId: "c2" });

    const res = await POST(jsonReq("http://localhost/api/purchases", "POST", draftBody("s2")));

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe("SUPPLIER_COMPANY_MISMATCH");
    expect(mocks.db.purchaseOrder.create).not.toHaveBeenCalled();
  });

  it("refuses a purchase that leaves a payable with no supplier", async () => {
    // PO-2026-000033 posted its entry to the payables account with no supplier,
    // so no supplier statement carried it and the balances stopped matching 2001.
    const res = await POST(
      jsonReq("http://localhost/api/purchases", "POST", {
        companyId: "c1",
        status: "RECEIVED",
        paymentMethod: "CREDIT",
        orderDate: "2026-10-03",
        items: [{ productId: "p1", quantity: 1, unitPrice: 150 }],
      }),
    );

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe("SUPPLIER_REQUIRED_FOR_PAYABLE");
    expect(mocks.db.purchaseOrder.create).not.toHaveBeenCalled();
  });

  it("still allows a cash purchase paid in full with no supplier", async () => {
    mocks.db.purchaseOrder.create.mockResolvedValue({
      id: "po1",
      status: "RECEIVED",
      companyId: "c1",
      supplierId: null,
      items: [{ productId: "p1", quantity: 1 }],
    });

    const res = await POST(
      jsonReq("http://localhost/api/purchases", "POST", {
        companyId: "c1",
        status: "RECEIVED",
        paymentMethod: "CASH",
        orderDate: "2026-10-03",
        items: [{ productId: "p1", quantity: 1, unitPrice: 150 }],
      }),
    );

    expect(res.status).toBe(201);
  });

  it("accepts a supplier from the order's own company", async () => {
    mocks.db.supplier.findUnique.mockResolvedValue({ id: "s1", companyId: "c1" });

    const res = await POST(jsonReq("http://localhost/api/purchases", "POST", draftBody("s1")));

    expect(res.status).toBe(201);
    expect(mocks.db.purchaseOrder.create).toHaveBeenCalled();
  });

  it("still accepts a supplier that is not tied to any company", async () => {
    mocks.db.supplier.findUnique.mockResolvedValue({ id: "s3", companyId: null });

    const res = await POST(jsonReq("http://localhost/api/purchases", "POST", draftBody("s3")));

    expect(res.status).toBe(201);
  });

  it("rejects moving an existing order onto another company's supplier", async () => {
    mocks.db.supplier.findUnique.mockResolvedValue({ id: "s2", companyId: "c2" });

    const res = await PUT(
      jsonReq("http://localhost/api/purchases/po1", "PUT", { supplierId: "s2" }),
      { params: Promise.resolve({ id: "po1" }) },
    );

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe("SUPPLIER_COMPANY_MISMATCH");
    expect(mocks.db.purchaseOrder.update).not.toHaveBeenCalled();
  });
});
