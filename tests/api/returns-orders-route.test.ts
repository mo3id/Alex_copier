import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const db = {
    salesOrder: { findMany: vi.fn() },
    purchaseOrder: { findMany: vi.fn() },
  };
  return { db, requirePageAccess: vi.fn(), requireAuth: vi.fn() };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: mocks.requireAuth,
  requirePageAccess: mocks.requirePageAccess,
}));

import { GET as salesOrders } from "@/app/api/returns/sales-orders/route";
import { GET as purchaseOrders } from "@/app/api/returns/purchase-orders/route";

const actor = { id: "u1", role: "ACCOUNTANT" };

describe("return invoice lists", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requirePageAccess.mockResolvedValue(actor);
    mocks.requireAuth.mockResolvedValue(actor);
  });

  it("filters sales invoices by the selected customer and reports what is still returnable", async () => {
    mocks.db.salesOrder.findMany.mockResolvedValue([
      {
        id: "so1",
        orderDate: new Date("2026-01-01"),
        createdAt: new Date("2026-01-01"),
        status: "DELIVERED",
        total: 200,
        customer: { id: "cu1", name: "Client" },
        items: [
          {
            id: "soi1",
            productId: "p1",
            unitPrice: 100,
            quantity: 2,
            product: {
              id: "p1",
              name: "Toner",
              sku: "T1",
              pricingTiers: null,
              inventoryItems: [{ quantity: 4 }, { quantity: 6 }],
            },
            returns: [{ quantity: 1 }],
          },
        ],
      },
    ]);

    const res = await salesOrders(
      new Request("http://localhost/api/returns/sales-orders?companyId=c1&customerId=cu1")
    );

    expect(res.status).toBe(200);
    expect(mocks.db.salesOrder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { companyId: "c1", customerId: "cu1", status: { not: "CANCELLED" } } })
    );
    const body = await res.json();
    expect(body[0].items[0]).toMatchObject({
      id: "soi1",
      productName: "Toner",
      unitPrice: 100,
      quantity: 2,
      returnedQuantity: 1,
      availableQuantity: 1,
      stock: 10,
    });
  });

  it("filters purchase invoices by the selected supplier", async () => {
    mocks.db.purchaseOrder.findMany.mockResolvedValue([
      {
        id: "po1",
        orderNumber: "PO-2026-000001",
        invoiceNumber: "INV-9",
        orderDate: new Date("2026-02-01"),
        createdAt: new Date("2026-02-01"),
        status: "RECEIVED",
        total: 100,
        supplier: { id: "su1", name: "Supplier" },
        items: [
          {
            id: "poi1",
            productId: "p1",
            unitPrice: 20,
            quantity: 5,
            product: { id: "p1", name: "Toner", sku: "T1", inventoryItems: [{ quantity: 3 }] },
            returns: [],
          },
        ],
      },
    ]);

    const res = await purchaseOrders(
      new Request("http://localhost/api/returns/purchase-orders?companyId=c1&supplierId=su1")
    );

    expect(res.status).toBe(200);
    expect(mocks.db.purchaseOrder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { companyId: "c1", supplierId: "su1", status: { not: "CANCELLED" } } })
    );
    const body = await res.json();
    expect(body[0]).toMatchObject({ orderNumber: "PO-2026-000001", invoiceNumber: "INV-9" });
    expect(body[0].items[0]).toMatchObject({ availableQuantity: 5, stock: 3 });
  });

  it("requires a company id", async () => {
    const res = await salesOrders(new Request("http://localhost/api/returns/sales-orders"));
    expect(res.status).toBe(400);
  });
});
