import { describe, it, expect, vi } from "vitest";

/**
 * Editing a received purchase order must move the shelf by the DIFFERENCE, not
 * by the new quantity on top of an old balance that is still there.
 *
 * The failure this pins: the edit reverses the old receipt (which removes the old
 * quantity) and then adds the full new quantity. When the old receipt was already
 * reversed — a second edit of the same order, or an unreceive followed by a
 * receive — the reversal is skipped, the old quantity stays, and the new one is
 * added again: the row inflates and the ledger no longer explains it. That is the
 * drift seen on the purchase-return rows of company2.
 */
const state = vi.hoisted(() => ({
  inventory: new Map<string, number>(),
  movements: [] as Array<{ id: string; warehouseId: string; productId: string; quantity: number; movementType: string; reversesMovementId?: string | null }>,
}));

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { assertStockMatchesLedger, reportStockMismatch, syncPurchaseStockAfterEdit } from "@/lib/stock-movement-helper";

function fakeTx() {
  return {
    warehouseInventory: {
      findUnique: async ({ where }: { where: { warehouseId_productId: { warehouseId: string; productId: string } } }) => {
        const key = `${where.warehouseId_productId.warehouseId}::${where.warehouseId_productId.productId}`;
        return state.inventory.has(key) ? { quantity: state.inventory.get(key)! } : null;
      },
      update: async ({ where, data }: any) => {
        const key = `${where.warehouseId_productId.warehouseId}::${where.warehouseId_productId.productId}`;
        state.inventory.set(key, data.quantity);
        return { quantity: data.quantity };
      },
      upsert: async ({ where, create, update }: any) => {
        const key = `${where.warehouseId_productId.warehouseId}::${where.warehouseId_productId.productId}`;
        state.inventory.set(key, state.inventory.has(key) ? update.quantity : create.quantity);
        return { quantity: state.inventory.get(key)! };
      },
    },
    stockMovement: {
      findMany: async ({ where }: any = {}) =>
        state.movements.filter(
          (m) =>
            (where.purchaseOrderId === undefined || true) &&
            (where.movementType === undefined || m.movementType === where.movementType) &&
            (where.reversesMovementId === undefined ||
              (where.reversesMovementId === null ? !m.reversesMovementId : Boolean(m.reversesMovementId))),
        ),
      create: async ({ data }: any) => {
        const row = { ...data, id: `m${state.movements.length + 1}` };
        state.movements.push(row);
        return row;
      },
    },
    product: { update: async () => ({}) },
  };
}

describe("editing a received purchase order", () => {
  it("does not add the new quantity on top of an already-reversed receipt", async () => {
    state.inventory.clear();
    state.movements.length = 0;
    // A receipt of 6 landed in wh-2 and was already reversed, so the shelf is at 0.
    state.inventory.set("wh-2::p1", 0);
    state.movements.push({ id: "m1", warehouseId: "wh-2", productId: "p1", quantity: 6, movementType: "PURCHASE_IN" });
    // It was already reversed by an earlier edit, so the reversal below is skipped
    // and the 6 is still on the shelf.
    state.movements.push({
      id: "m2",
      warehouseId: "wh-2",
      productId: "p1",
      quantity: 6,
      movementType: "PURCHASE_RETURN_OUT",
      reversesMovementId: "m1",
    });

    await syncPurchaseStockAfterEdit(fakeTx() as never, {
      purchaseOrderId: "po1",
      oldWarehouseId: "wh-2",
      newWarehouseId: "wh-2",
      oldItems: [{ productId: "p1", quantity: 6 }],
      newItems: [{ productId: "p1", quantity: 8 }],
    });

    // The shelf already holds the 6; the edit adds only the 2 it added to the
    // order, so it must read 8 and not 14.
    expect(state.inventory.get("wh-2::p1")).toBe(8);
  });

  it("moves the goods to the new warehouse when the line changes store", async () => {
    state.inventory.clear();
    state.movements.length = 0;
    state.inventory.set("wh-2::p1", 6);
    state.movements.push({ id: "m1", warehouseId: "wh-2", productId: "p1", quantity: 6, movementType: "PURCHASE_IN" });

    await syncPurchaseStockAfterEdit(fakeTx() as never, {
      purchaseOrderId: "po1",
      oldWarehouseId: "wh-2",
      newWarehouseId: "wh-3",
      oldItems: [{ productId: "p1", quantity: 6 }],
      newItems: [{ productId: "p1", quantity: 6, warehouseId: "wh-3" } as never],
    });

    expect(state.inventory.get("wh-2::p1")).toBe(0);
    expect(state.inventory.get("wh-3::p1")).toBe(6);
  });

  it("does not touch the shelf for a price-only edit", async () => {
    state.inventory.clear();
    state.movements.length = 0;
    state.inventory.set("wh-2::p1", 6);
    state.movements.push({ id: "m1", warehouseId: "wh-2", productId: "p1", quantity: 6, movementType: "PURCHASE_IN" });

    await syncPurchaseStockAfterEdit(fakeTx() as never, {
      purchaseOrderId: "po1",
      oldWarehouseId: "wh-2",
      newWarehouseId: "wh-2",
      oldItems: [{ productId: "p1", quantity: 6, unitPrice: 10 }],
      newItems: [{ productId: "p1", quantity: 6, unitPrice: 12 }],
    });

    expect(state.inventory.get("wh-2::p1")).toBe(6);
    expect(state.movements).toHaveLength(1);
  });

  it("moves the shelf by the difference when the quantity changes", async () => {
    state.inventory.clear();
    state.movements.length = 0;
    state.inventory.set("wh-2::p1", 6);
    state.movements.push({ id: "m1", warehouseId: "wh-2", productId: "p1", quantity: 6, movementType: "PURCHASE_IN" });

    await syncPurchaseStockAfterEdit(fakeTx() as never, {
      purchaseOrderId: "po1",
      oldWarehouseId: "wh-2",
      newWarehouseId: "wh-2",
      oldItems: [{ productId: "p1", quantity: 6 }],
      newItems: [{ productId: "p1", quantity: 8 }],
    });

    expect(state.inventory.get("wh-2::p1")).toBe(8);
  });
});

describe("the stock/ledger invariant", () => {
  it("catches a balance no movement explains", async () => {
    state.inventory.clear();
    state.movements.length = 0;
    state.inventory.set("wh-2::p1", 9);
    state.movements.push({ id: "m1", warehouseId: "wh-2", productId: "p1", quantity: 6, movementType: "PURCHASE_IN" });

    await expect(assertStockMatchesLedger(fakeTx() as never, "wh-2", "p1", "اختبار")).rejects.toThrow(
      /مش مطابق لحركاته/,
    );
  });

  it("passes when the balance is the signed sum of the movements", async () => {
    state.inventory.clear();
    state.movements.length = 0;
    state.inventory.set("wh-2::p1", 2);
    state.movements.push({ id: "m1", warehouseId: "wh-2", productId: "p1", quantity: 6, movementType: "PURCHASE_IN" });
    state.movements.push({ id: "m2", warehouseId: "wh-2", productId: "p1", quantity: 4, movementType: "SALE_OUT" });

    await expect(assertStockMatchesLedger(fakeTx() as never, "wh-2", "p1", "اختبار")).resolves.toBeUndefined();
  });
});

describe("the detect-only report", () => {
  it("writes one audit line naming the row, the ledger and the difference", async () => {
    state.inventory.clear();
    state.movements.length = 0;
    state.inventory.set("wh-2::p1", 9);
    state.movements.push({ id: "m1", warehouseId: "wh-2", productId: "p1", quantity: 6, movementType: "PURCHASE_IN" });
    const created: any[] = [];
    const tx = { ...fakeTx(), auditLog: { create: async ({ data }: any) => created.push(data) } };

    await reportStockMismatch(tx as never, "wh-2", "p1", "اختبار");

    expect(created).toHaveLength(1);
    expect(created[0].after).toMatchObject({ balance: 9, ledger: 6, difference: 3, warehouseId: "wh-2", productId: "p1" });
  });

  it("writes nothing when the two agree", async () => {
    state.inventory.clear();
    state.movements.length = 0;
    state.inventory.set("wh-2::p1", 6);
    state.movements.push({ id: "m1", warehouseId: "wh-2", productId: "p1", quantity: 6, movementType: "PURCHASE_IN" });
    const created: any[] = [];
    const tx = { ...fakeTx(), auditLog: { create: async ({ data }: any) => created.push(data) } };

    await reportStockMismatch(tx as never, "wh-2", "p1", "اختبار");

    expect(created).toHaveLength(0);
  });
});
