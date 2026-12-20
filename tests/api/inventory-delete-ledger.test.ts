import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Defect 7: deleting a warehouse balance row left the stock movements that
 * produced it in the ledger, so StockMovement said +5 while the balance was
 * gone (quantity 0 / no row). The screen showed the item as empty stock while
 * the movement history still carried the units, and any report rebuilt from
 * movements would bring them back.
 *
 * The balance is a running total, not a document. The route now refuses to
 * delete a row that has movements and points the user at an adjustment.
 */

const { warehouseInventory, stockMovement } = vi.hoisted(() => ({
  warehouseInventory: { findUnique: vi.fn(), delete: vi.fn() },
  stockMovement: { count: vi.fn() },
}));

vi.mock("@/lib/prisma", () => ({ prisma: { warehouseInventory, stockMovement } }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: vi.fn(),
  requireAction: vi.fn(async () => ({ id: "accountant-1", companyId: null, role: "ACCOUNTANT" })),
  requirePageAccess: vi.fn(),
}));

import { DELETE } from "@/app/api/inventory/route";

const del = (id: string) =>
  DELETE(new Request(`http://localhost/api/inventory?id=${encodeURIComponent(id)}`, { method: "DELETE" }));

describe("DELETE /api/inventory keeps the ledger and the balances in agreement", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    warehouseInventory.findUnique.mockResolvedValue({
      id: "wi-1",
      productId: "product-1",
      warehouseId: "wh-1",
      quantity: 5,
      warehouse: { companyId: "company1" },
    });
  });

  it("refuses to delete a balance that still has stock movements", async () => {
    stockMovement.count.mockResolvedValue(1);

    const res = await del("wi-1");
    const body = await res.json();

    expect(res.status).toBe(409);
    expect(body.code).toBe("HAS_MOVEMENTS");
    expect(body.error).toContain("حركة تسوية");
    expect(warehouseInventory.delete).not.toHaveBeenCalled();
  });

  it("still deletes a balance row that no movement produced", async () => {
    stockMovement.count.mockResolvedValue(0);

    const res = await del("wi-1");

    expect(res.status).toBe(200);
    expect(warehouseInventory.delete).toHaveBeenCalledWith({ where: { id: "wi-1" } });
  });

  it("checks the movements of that product in that warehouse only", async () => {
    stockMovement.count.mockResolvedValue(0);

    await del("wi-1");

    expect(stockMovement.count).toHaveBeenCalledWith({
      where: { productId: "product-1", warehouseId: "wh-1" },
    });
  });
});
