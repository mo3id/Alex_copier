import { beforeEach, describe, expect, it, vi } from "vitest";
import { requiredPageForPath } from "@/lib/route-access";

const {
  requireActionMock,
  requireAuthMock,
  prismaMock,
  txMock,
} = vi.hoisted(() => {
  const tx = {
    warehouseInventory: { findUnique: vi.fn(), update: vi.fn(), create: vi.fn() },
    stockMovement: { create: vi.fn() },
    product: { update: vi.fn() },
    // The refusal now writes its own line to the change log.
    auditLog: { create: vi.fn() },
  };
  const prisma = {
    $transaction: vi.fn(async (cb: (t: typeof tx) => Promise<unknown>) => cb(tx)),
    company: { findUnique: vi.fn() },
    supplier: { findUnique: vi.fn() },
    // The archive is refused while stock is on hand, so the route reads the
    // quantities before it decides; this store answers «none left».
    warehouseInventory: { count: vi.fn(), deleteMany: vi.fn(), findMany: vi.fn(async () => []) },
    // Counted as live: an entry naming the product is a record it is still in.
    journalEntry: { count: vi.fn(async () => 0) },
    salesOrderItem: { count: vi.fn() },
    purchaseOrderItem: { count: vi.fn() },
    returnTransaction: { count: vi.fn() },
    machine: { count: vi.fn() },
    sparePartCustody: { count: vi.fn() },
    contractMachine: { count: vi.fn() },
    serviceRequest: { count: vi.fn() },
    machineReplacement: { count: vi.fn() },
    product: { findUnique: vi.fn(), update: vi.fn(), count: vi.fn().mockResolvedValue(1) },
  };
  return {
    requireActionMock: vi.fn(),
    requireAuthMock: vi.fn(),
    prismaMock: prisma,
    txMock: tx,
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAction: requireActionMock,
  requireAuth: requireAuthMock,
  requirePageAccess: vi.fn(),
}));

import { POST as createPurchase } from "@/app/api/purchases/route";
import { POST as createInventoryMovement } from "@/app/api/inventory/route";
import { DELETE as deleteProduct } from "@/app/api/products/[id]/route";

describe("QA a1dc810 fixes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireActionMock.mockResolvedValue({ id: "gm_1", role: "GENERAL_MANAGER", companyId: null });
    requireAuthMock.mockResolvedValue({ id: "gm_1", role: "GENERAL_MANAGER", companyId: null });
  });

  it("P1-3: route-access maps /, /dashboard, /notifications to dashboard and keeps /guides & /unauthorized public", () => {
    expect(requiredPageForPath("/")).toBe("dashboard");
    expect(requiredPageForPath("/dashboard")).toBe("dashboard");
    expect(requiredPageForPath("/notifications")).toBe("dashboard");
    expect(requiredPageForPath("/guides")).toBeNull();
    expect(requiredPageForPath("/unauthorized")).toBeNull();
    expect(requiredPageForPath("/settings/roles")).toBe("rolesPermissions");
  });

  it("P2-8: POST /api/purchases rejects DRAFT with CASH payment instead of dropping payment silently", async () => {
    prismaMock.company.findUnique.mockResolvedValue({ id: "comp_1" });
    prismaMock.supplier.findUnique.mockResolvedValue({ id: "sup_1", companyId: "comp_1" });
    prismaMock.product.count.mockResolvedValueOnce(1).mockResolvedValueOnce(0);

    const req = new Request("http://localhost/api/purchases", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        companyId: "comp_1",
        supplierId: "sup_1",
        status: "DRAFT",
        paymentMethod: "CASH",
        orderDate: "2026-10-03",
        items: [{ productId: "p1", quantity: 1, unitPrice: 100 }],
      }),
    });
    const res = await createPurchase(req);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe("DRAFT_CANNOT_BE_PAID");
  });

  it("P3-14: POST /api/inventory distinguishes ZERO_STOCK from INSUFFICIENT_STOCK with counts", async () => {
    txMock.warehouseInventory.findUnique.mockResolvedValueOnce(null);
    const zeroRes = await createInventoryMovement(
      new Request("http://localhost/api/inventory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          warehouseId: "wh_1",
          productId: "p_1",
          quantity: 3,
          movementType: "ADJUSTMENT",
          notes: "تسوية اختبار",
        }),
      }),
    );
    expect(zeroRes.status).toBe(409);
    expect((await zeroRes.json()).code).toBe("ZERO_STOCK");

    txMock.warehouseInventory.findUnique.mockResolvedValueOnce({ quantity: 2 });
    const lowRes = await createInventoryMovement(
      new Request("http://localhost/api/inventory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          warehouseId: "wh_1",
          productId: "p_1",
          quantity: 5,
          movementType: "ADJUSTMENT",
          notes: "تسوية اختبار",
        }),
      }),
    );
    expect(lowRes.status).toBe(409);
    const lowBody = await lowRes.json();
    expect(lowBody.code).toBe("INSUFFICIENT_STOCK");
    expect(lowBody.error).toContain("5");
    expect(lowBody.error).toContain("2");
  });

  it("P3-12: DELETE /api/products/[id] returns Arabic archive message when product is referenced", async () => {
    prismaMock.product.findUnique.mockResolvedValue({ id: "p_used", companyId: "comp_1" });
    prismaMock.warehouseInventory.count.mockResolvedValue(2);
    prismaMock.salesOrderItem.count.mockResolvedValue(0);
    prismaMock.purchaseOrderItem.count.mockResolvedValue(0);
    prismaMock.returnTransaction.count.mockResolvedValue(0);
    prismaMock.machine.count.mockResolvedValue(0);
    prismaMock.sparePartCustody.count.mockResolvedValue(0);
    prismaMock.contractMachine.count.mockResolvedValue(0);
    prismaMock.serviceRequest.count.mockResolvedValue(0);
    prismaMock.machineReplacement.count.mockResolvedValue(0);

    const res = await deleteProduct(new Request("http://localhost/api/products/p_used"), {
      params: Promise.resolve({ id: "p_used" }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.archived).toBe(true);
    // The sentence names the item, the reason and the way back — not just
    // «تم الأرشفة».
    expect(body.message).toContain("مش بيتحذف");
    expect(body.message).toContain("مؤرشف");
  });
});
