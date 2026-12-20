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
    supplierPayment: { findUnique: vi.fn(), aggregate: vi.fn(async () => ({ _sum: { amount: 0 } })), create: vi.fn(async () => ({ id: "sp1" })), update: vi.fn(), delete: vi.fn(), deleteMany: vi.fn() },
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
  // Action guards delegate to the page guard: these tests decide who is
  // allowed, not which action, and the page answer is what they mean.
  requireAction: (page: string) => mocks.requirePageAccess(page),
  requireAnyAction: (page: string) => mocks.requirePageAccess(page),
}));

import { POST } from "@/app/api/purchases/route";
import { PUT } from "@/app/api/purchases/[id]/route";

const gm = { id: "u1", role: "GENERAL_MANAGER" };
const jsonReq = (url: string, method: string, body: object) =>
  new Request(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

describe("purchases stock receive (Phase 1)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requirePageAccess.mockResolvedValue(gm);
    mocks.db.$transaction.mockImplementation(async (cb: (tx: typeof mocks.db) => Promise<unknown>) => cb(mocks.db));
    mocks.db.product.count.mockReset().mockResolvedValueOnce(1).mockResolvedValueOnce(0);
    mocks.db.warehouseInventory.findMany.mockResolvedValue([]);
    mocks.db.warehouseInventory.findUnique.mockResolvedValue(null);
    mocks.db.company.findUnique.mockResolvedValue({ id: "c1" });
    mocks.db.supplier.findUnique.mockResolvedValue({ id: "s1", name: "مورد" });
    mocks.db.supplierPayment.findUnique.mockResolvedValue(null);
    mocks.db.warehouse.findFirst.mockResolvedValue({ id: "w1", companyId: "c1", isMain: true });
  });

  it("POST with DRAFT status never touches inventory", async () => {
    mocks.db.purchaseOrder.create.mockResolvedValue({
      id: "po1",
      status: "DRAFT",
      companyId: "c1",
      items: [{ productId: "p1", quantity: 2 }],
    });
    mocks.db.purchaseOrder.findUnique.mockResolvedValue({
      id: "po1",
      status: "DRAFT",
      companyId: "c1",
      items: [{ productId: "p1", quantity: 2 }],
    });

    const res = await POST(jsonReq("http://localhost/api/purchases", "POST", {
      companyId: "c1",
      supplierId: "s1",
      status: "DRAFT",
      orderDate: "2026-10-03",
      items: [{ productId: "p1", quantity: 2, unitPrice: 50 }],
    }));

    expect(res.status).toBe(201);
    expect(mocks.db.warehouseInventory.upsert).not.toHaveBeenCalled();
    expect(mocks.db.stockMovement.create).not.toHaveBeenCalled();
  });

  it("POST with RECEIVED status stocks in with a real purchaseOrderId link", async () => {
    mocks.db.purchaseOrder.create.mockResolvedValue({
      id: "po1",
      status: "RECEIVED",
      companyId: "c1",
      items: [{ productId: "p1", quantity: 2 }],
    });
    mocks.db.purchaseOrder.findUnique.mockResolvedValue({
      id: "po1",
      status: "RECEIVED",
      companyId: "c1",
      items: [{ productId: "p1", quantity: 2 }],
    });

    const res = await POST(jsonReq("http://localhost/api/purchases", "POST", {
      companyId: "c1",
      supplierId: "s1",
      status: "RECEIVED",
      orderDate: "2026-10-03",
      items: [{ productId: "p1", quantity: 2, unitPrice: 50 }],
    }));

    expect(res.status).toBe(201);
    const created = mocks.db.stockMovement.create.mock.calls[0][0];
    expect(created.data.movementType).toBe("PURCHASE_IN");
    expect(created.data.purchaseOrderId).toBe("po1");
    expect(created.data.quantity).toBe(2);
    const createdInventory = mocks.db.warehouseInventory.create.mock.calls[0][0];
    expect(createdInventory.data.quantity).toBe(2);
  });

  it("PUT CONFIRMED -> RECEIVED stocks in", async () => {
    mocks.db.purchaseOrder.findUnique.mockResolvedValue({
      id: "po1",
      companyId: "c1",
      status: "CONFIRMED",
      items: [{ productId: "p1", quantity: 2 }],
    });
    mocks.db.purchaseOrder.update.mockResolvedValue({
      id: "po1",
      status: "RECEIVED",
      companyId: "c1",
      items: [{ productId: "p1", quantity: 2 }],
    });

    const res = await PUT(
      jsonReq("http://localhost/api/purchases/po1", "PUT", { status: "RECEIVED" }),
      { params: Promise.resolve({ id: "po1" }) },
    );

    expect(res.status).toBe(200);
    const created = mocks.db.stockMovement.create.mock.calls[0][0];
    expect(created.data.movementType).toBe("PURCHASE_IN");
    expect(created.data.purchaseOrderId).toBe("po1");
  });

  it("PUT RECEIVED -> CONFIRMED reverses stock, never negative", async () => {
    mocks.db.purchaseOrder.findUnique.mockResolvedValue({
      id: "po1",
      companyId: "c1",
      status: "RECEIVED",
      items: [{ productId: "p1", quantity: 2 }],
    });
    mocks.db.purchaseOrder.update.mockResolvedValue({
      id: "po1",
      status: "CONFIRMED",
      companyId: "c1",
      items: [{ productId: "p1", quantity: 2 }],
    });
    mocks.db.stockMovement.findMany.mockResolvedValue([
      { id: "mv-1", warehouseId: "w1", productId: "p1", quantity: 2, movementType: "PURCHASE_IN" },
    ]);
    mocks.db.warehouseInventory.findUnique.mockResolvedValue({ quantity: 5 });

    const res = await PUT(
      jsonReq("http://localhost/api/purchases/po1", "PUT", { status: "CONFIRMED" }),
      { params: Promise.resolve({ id: "po1" }) },
    );

    expect(res.status).toBe(200);
    expect(mocks.db.warehouseInventory.update).toHaveBeenCalled();
    const update = mocks.db.warehouseInventory.update.mock.calls[0][0];
    expect(update.data.quantity).toBe(3);
    // The receipt stays in the ledger and a reversal row cancels it; nothing is
    // deleted, so the history still explains the balance.
    const reversal = mocks.db.stockMovement.create.mock.calls[0][0];
    expect(reversal.data.movementType).toBe("PURCHASE_RETURN_OUT");
    expect(reversal.data.reversesMovementId).toBe("mv-1");
    expect(mocks.db.stockMovement.deleteMany).not.toHaveBeenCalled();
  });

  it("PUT un-receive refuses when stock would go negative (409)", async () => {
    mocks.db.purchaseOrder.findUnique.mockResolvedValue({
      id: "po1",
      companyId: "c1",
      status: "RECEIVED",
      items: [{ productId: "p1", quantity: 2 }],
    });
    mocks.db.stockMovement.findMany.mockResolvedValue([
      { id: "mv-1", warehouseId: "w1", productId: "p1", quantity: 2, movementType: "PURCHASE_IN" },
    ]);
    mocks.db.warehouseInventory.findUnique.mockResolvedValue({ quantity: 1 });

    const res = await PUT(
      jsonReq("http://localhost/api/purchases/po1", "PUT", { status: "CONFIRMED" }),
      { params: Promise.resolve({ id: "po1" }) },
    );

    expect(res.status).toBe(409);
  });

  it("PUT allows items on the receive call itself, since received quantities can differ", async () => {
    // Receiving is where the order meets reality: the supplier may deliver 3 of
    // the 2 ordered, so the receive request is allowed to carry the actual
    // quantities. Stock is posted for what was actually received.
    mocks.db.purchaseOrder.findUnique
      // the guard's "what is the order now" read
      .mockResolvedValueOnce({
        id: "po1",
        companyId: "c1",
        status: "CONFIRMED",
        items: [{ productId: "p1", quantity: 2 }],
      })
      // the post-write re-read the receive path uses to decide what to stock in
      .mockResolvedValue({
        id: "po1",
        companyId: "c1",
        status: "RECEIVED",
        items: [{ productId: "p1", quantity: 3, unitPrice: 50 }],
      });
    mocks.db.purchaseOrder.update.mockResolvedValue({
      id: "po1",
      status: "RECEIVED",
      companyId: "c1",
      items: [{ productId: "p1", quantity: 3 }],
    });

    const res = await PUT(
      jsonReq("http://localhost/api/purchases/po1", "PUT", {
        status: "RECEIVED",
        items: [{ productId: "p1", quantity: 3, unitPrice: 50 }],
      }),
      { params: Promise.resolve({ id: "po1" }) },
    );

    expect(res.status).toBe(200);
    const created = mocks.db.stockMovement.create.mock.calls[0][0];
    expect(created.data.quantity).toBe(3);
    expect(created.data.movementType).toBe("PURCHASE_IN");
  });

  it("PUT edits an already-received order and moves stock by the difference", async () => {
    // The customer must be able to correct a received invoice. Only the delta
    // reaches inventory: 2 -> 3 adds one unit, never a full reverse + re-receive.
    mocks.db.purchaseOrder.findUnique.mockResolvedValue({
      id: "po1",
      companyId: "c1",
      supplierId: "s1",
      status: "RECEIVED",
      total: 100,
      orderDate: new Date("2026-01-01"),
      paymentMethod: "CASH",
      paymentStatus: "PAID",
      paidAmount: 100,
      items: [{ productId: "p1", quantity: 2, unitPrice: 50 }],
    });
    mocks.db.purchaseOrder.update.mockResolvedValue({
      id: "po1",
      status: "RECEIVED",
      companyId: "c1",
      supplierId: "s1",
      total: 150,
      orderDate: new Date("2026-01-01"),
      paymentMethod: "CASH",
      paymentStatus: "PAID",
      paidAmount: 150,
      items: [{ productId: "p1", quantity: 3, unitPrice: 50 }],
    });
    mocks.db.supplierPayment.findUnique.mockResolvedValue(null);
    // A live balance, so the reversal and the new receipt both read what the
    // previous step wrote — a fixed mock would hide a double count.
    let stock = 5;
    mocks.db.warehouseInventory.findUnique.mockImplementation(async () => ({ quantity: stock }));
    mocks.db.warehouseInventory.update.mockImplementation(async ({ data }: { data: { quantity: number } }) => {
      stock = data.quantity;
      return { quantity: stock };
    });
    mocks.db.warehouseInventory.upsert.mockImplementation(async ({ update }: { update: { quantity: number } }) => {
      stock = update.quantity;
      return { quantity: stock };
    });
    // The receipt the order already carries (2 units) — the edit cancels it and
    // writes the new quantity instead of deleting the history.
    mocks.db.stockMovement.findMany.mockResolvedValue([
      { id: "mv-1", warehouseId: "w1", productId: "p1", quantity: 2, movementType: "PURCHASE_IN" },
    ]);

    const res = await PUT(
      jsonReq("http://localhost/api/purchases/po1", "PUT", {
        status: "RECEIVED",
        items: [{ productId: "p1", quantity: 3, unitPrice: 50 }],
      }),
      { params: Promise.resolve({ id: "po1" }) },
    );

    expect(res.status).toBe(200);
    // 5 on hand, the old 2 come back out, the new 3 go in: 6, and the ledger
    // says exactly that.
    expect(stock).toBe(6);
    expect(mocks.db.stockMovement.deleteMany).not.toHaveBeenCalled();
    const rows = mocks.db.stockMovement.create.mock.calls.map((c) => c[0].data);
    expect(rows.map((r) => r.movementType)).toEqual(["PURCHASE_RETURN_OUT", "PURCHASE_IN"]);
    expect(rows[0].reversesMovementId).toBe("mv-1");
    expect(rows[1].quantity).toBe(3);
  });

  it("PUT edits a received order's prices without touching stock", async () => {
    mocks.db.purchaseOrder.findUnique.mockResolvedValue({
      id: "po1",
      companyId: "c1",
      supplierId: "s1",
      status: "RECEIVED",
      total: 100,
      orderDate: new Date("2026-01-01"),
      paymentMethod: "CASH",
      paymentStatus: "PAID",
      paidAmount: 100,
      items: [{ productId: "p1", quantity: 2, unitPrice: 50 }],
    });
    mocks.db.purchaseOrder.update.mockResolvedValue({
      id: "po1",
      status: "RECEIVED",
      companyId: "c1",
      supplierId: "s1",
      total: 120,
      orderDate: new Date("2026-01-01"),
      paymentMethod: "CASH",
      paymentStatus: "PAID",
      paidAmount: 120,
      items: [{ productId: "p1", quantity: 2, unitPrice: 60 }],
    });
    mocks.db.supplierPayment.findUnique.mockResolvedValue(null);

    const res = await PUT(
      jsonReq("http://localhost/api/purchases/po1", "PUT", {
        status: "RECEIVED",
        items: [{ productId: "p1", quantity: 2, unitPrice: 60 }],
      }),
      { params: Promise.resolve({ id: "po1" }) },
    );

    expect(res.status).toBe(200);
    expect(mocks.db.warehouseInventory.upsert).not.toHaveBeenCalled();
    expect(mocks.db.warehouseInventory.update).not.toHaveBeenCalled();
    expect(mocks.db.product.update).toHaveBeenCalledWith({
      where: { id: "p1" },
      data: { purchasePrice: 60 },
    });
  });

  it("PUT refuses an edit that would take stock negative (409)", async () => {
    mocks.db.purchaseOrder.findUnique.mockResolvedValue({
      id: "po1",
      companyId: "c1",
      supplierId: "s1",
      status: "RECEIVED",
      total: 100,
      orderDate: new Date("2026-01-01"),
      paymentMethod: "CASH",
      paymentStatus: "PAID",
      paidAmount: 100,
      items: [{ productId: "p1", quantity: 5, unitPrice: 20 }],
    });
    mocks.db.purchaseOrder.update.mockResolvedValue({
      id: "po1",
      status: "RECEIVED",
      companyId: "c1",
      supplierId: "s1",
      total: 40,
      orderDate: new Date("2026-01-01"),
      paymentMethod: "CASH",
      paymentStatus: "PAID",
      paidAmount: 40,
      items: [{ productId: "p1", quantity: 2, unitPrice: 20 }],
    });
    mocks.db.supplierPayment.findUnique.mockResolvedValue(null);
    mocks.db.warehouseInventory.findUnique.mockResolvedValue({ quantity: 1 });

    const res = await PUT(
      jsonReq("http://localhost/api/purchases/po1", "PUT", {
        status: "RECEIVED",
        items: [{ productId: "p1", quantity: 2, unitPrice: 20 }],
      }),
      { params: Promise.resolve({ id: "po1" }) },
    );

    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.code).toBe("INSUFFICIENT_STOCK");
  });
});
