import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  requireActionMock,
  requireAuthMock,
  requirePageAccessMock,
  prismaMock,
  txMock,
} = vi.hoisted(() => {
  const tx = {
    product: { update: vi.fn() },
    warehouse: { findFirst: vi.fn(), create: vi.fn() },
    warehouseInventory: { upsert: vi.fn() },
    stockMovement: { create: vi.fn() },
  };
  const prisma = {
    $transaction: vi.fn(async (cb: (t: typeof tx) => Promise<unknown>) => cb(tx)),
    product: { findUnique: vi.fn() },
    warehouse: { findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn() },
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

import { PUT as updateProduct } from "@/app/api/products/[id]/route";
import { GET as getWarehouses } from "@/app/api/warehouses/route";
import { PATCH as patchWarehouse } from "@/app/api/warehouses/[id]/route";
import { receivePurchaseIntoStock, reversePurchaseFromStock } from "@/lib/stock-movement-helper";

describe("QA 94b401e fixes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireActionMock.mockResolvedValue({ id: "gm_1", role: "GENERAL_MANAGER", companyId: null });
    requireAuthMock.mockResolvedValue({ id: "gm_1", role: "GENERAL_MANAGER", companyId: null });
    requirePageAccessMock.mockResolvedValue({ id: "gm_1", role: "GENERAL_MANAGER", companyId: null });
  });

  it("Item 1: PUT /api/products/[id] without quantity does not touch warehouseInventory or stockMovement", async () => {
    prismaMock.product.findUnique.mockResolvedValue({ id: "prod_1", companyId: "company1" });
    txMock.product.update.mockResolvedValue({
      id: "prod_1",
      companyId: "company1",
      purchasePrice: 500,
    });

    const req = new Request("http://localhost/api/products/prod_1", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ purchasePrice: 500 }),
    });
    const res = await updateProduct(req, { params: Promise.resolve({ id: "prod_1" }) });
    expect(res.status).toBe(200);
    expect(txMock.warehouseInventory.upsert).not.toHaveBeenCalled();
    expect(txMock.stockMovement.create).not.toHaveBeenCalled();
  });

  it("Item 3: PATCH /api/warehouses/[id] archives warehouse even with movements, and GET hides archived by default", async () => {
    prismaMock.warehouse.findUnique.mockResolvedValue({ id: "wh_1", name: "مخزن", isActive: true });
    prismaMock.warehouse.update.mockResolvedValue({ id: "wh_1", name: "مخزن", isActive: false });

    const patchRes = await patchWarehouse(
      new Request("http://localhost/api/warehouses/wh_1", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: false }),
      }),
      { params: Promise.resolve({ id: "wh_1" }) },
    );
    expect(patchRes.status).toBe(200);
    expect(prismaMock.warehouse.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "wh_1" }, data: { isActive: false } }),
    );

    prismaMock.warehouse.findMany.mockResolvedValue([]);
    await getWarehouses(new Request("http://localhost/api/warehouses"));
    expect(prismaMock.warehouse.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { company: { archivedAt: null }, isActive: true },
      }),
    );

    await getWarehouses(new Request("http://localhost/api/warehouses?includeInactive=true"));
    expect(prismaMock.warehouse.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { company: { archivedAt: null } },
      }),
    );
  });

  it("Item 2: reversePurchaseFromStock restores product.purchasePrice to the price before receipt", async () => {
    let currentPrice: number | null = 500;
    let recordedMovement: { warehouseId: string; productId: string; quantity: number; notes: string } | null = null;
    const invQty = new Map<string, number>();

    const tx = {
      warehouseInventory: {
        findMany: vi.fn().mockResolvedValue([]),
        findUnique: vi.fn(async ({ where }: { where: { warehouseId_productId: { warehouseId: string; productId: string } } }) => {
          const k = `${where.warehouseId_productId.warehouseId}:${where.warehouseId_productId.productId}`;
          return invQty.has(k) ? { quantity: invQty.get(k) } : null;
        }),
        create: vi.fn(async ({ data }: { data: { warehouseId: string; productId: string; quantity: number } }) => {
          invQty.set(`${data.warehouseId}:${data.productId}`, data.quantity);
        }),
        update: vi.fn(async ({ where, data }: { where: { warehouseId_productId: { warehouseId: string; productId: string } }; data: { quantity: number } }) => {
          invQty.set(`${where.warehouseId_productId.warehouseId}:${where.warehouseId_productId.productId}`, data.quantity);
        }),
      },
      product: {
        findMany: vi.fn(async () => [{ id: "p1", purchasePrice: currentPrice }]),
        update: vi.fn(async ({ data }: { data: { purchasePrice: number | null } }) => {
          currentPrice = data.purchasePrice;
        }),
      },
      stockMovement: {
        create: vi.fn(async ({ data }: { data: { warehouseId: string; productId: string; quantity: number; movementType: string; notes: string } }) => {
          if (data.movementType === "PURCHASE_IN") recordedMovement = { id: "mv-1", ...data };
        }),
        findMany: vi.fn(async (args: { where?: { reversesMovementId?: unknown } } = {}) => {
          // The reversal lookup asks for rows that already cancel something.
          if (args?.where && "reversesMovementId" in args.where) return [];
          return recordedMovement ? [recordedMovement] : [];
        }),
        deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    };

    await receivePurchaseIntoStock(tx as never, {
      purchaseOrderId: "po_1",
      warehouseId: "wh_1",
      items: [{ productId: "p1", quantity: 2, unitPrice: 700 }],
    });
    expect(currentPrice).toBe(700);
    expect(invQty.get("wh_1:p1")).toBe(2);

    await reversePurchaseFromStock(tx as never, "po_1");
    expect(currentPrice).toBe(500);
    expect(invQty.get("wh_1:p1")).toBe(0);
  });
});
