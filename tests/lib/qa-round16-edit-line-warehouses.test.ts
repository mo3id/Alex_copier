import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import path from "path";
import { syncPurchaseStockAfterEdit } from "@/lib/stock-movement-helper";

/**
 * An edit must put the goods back where they came from.
 *
 * Creating an invoice already carried a warehouse on every line. The edit
 * screens threw that away and wrote everything to the company's main store, so
 * editing an invoice that was spread over two stores emptied the wrong one and
 * made a later return come back to the wrong one too.
 */

type Row = { warehouseId: string; productId: string; quantity: number };
type Movement = {
  id: string;
  warehouseId: string;
  productId: string;
  quantity: number;
  movementType: string;
  purchaseOrderId?: string | null;
  reversesMovementId?: string | null;
  notes?: string | null;
};

const PO = "po-1";
const MAIN = "wh-main";
const SECOND = "wh-second";

function buildTx(state: { inventory: Row[]; movements: Movement[]; seq: { n: number } }) {
  return {
    stockMovement: {
      findMany: async ({ where }: any) =>
        state.movements.filter(
          (m) =>
            (!where.purchaseOrderId || m.purchaseOrderId === where.purchaseOrderId) &&
            (!where.movementType || m.movementType === where.movementType) &&
            (where.reversesMovementId === undefined || Boolean(m.reversesMovementId)),
        ),
      create: async ({ data }: any) => {
        const row = { id: `mv-${++state.seq.n}`, ...data } as Movement;
        state.movements.push(row);
        return row;
      },
    },
    warehouseInventory: {
      findUnique: async ({ where }: any) => {
        const key = where.warehouseId_productId;
        return (
          state.inventory.find((r) => r.warehouseId === key.warehouseId && r.productId === key.productId) ?? null
        );
      },
      update: async ({ where, data }: any) => {
        const key = where.warehouseId_productId;
        const row = state.inventory.find(
          (r) => r.warehouseId === key.warehouseId && r.productId === key.productId,
        )!;
        row.quantity = typeof data.quantity === "object" ? row.quantity + data.quantity.increment : data.quantity;
        return row;
      },
      upsert: async ({ where, update, create }: any) => {
        const key = where.warehouseId_productId;
        const row = state.inventory.find(
          (r) => r.warehouseId === key.warehouseId && r.productId === key.productId,
        );
        if (row) {
          row.quantity = typeof update.quantity === "object" ? row.quantity + update.quantity.increment : update.quantity;
          return row;
        }
        state.inventory.push({ ...create });
        return create;
      },
    },
    product: {
      findUnique: async () => ({ purchasePrice: 10 }),
      update: async () => ({}),
    },
    purchaseOrderItem: { findFirst: async () => null },
  } as never;
}

function seed() {
  return {
    seq: { n: 0 },
    inventory: [
      { warehouseId: MAIN, productId: "p1", quantity: 5 },
      { warehouseId: SECOND, productId: "p1", quantity: 4 },
    ] as Row[],
    movements: [
      { id: "m1", warehouseId: MAIN, productId: "p1", quantity: 5, movementType: "PURCHASE_IN", purchaseOrderId: PO },
      { id: "m2", warehouseId: SECOND, productId: "p1", quantity: 4, movementType: "PURCHASE_IN", purchaseOrderId: PO },
    ] as Movement[],
  };
}

describe("editing a received purchase order keeps every line's warehouse", () => {
  it("re-receives each line into the store it names, not into the main one", async () => {
    const state = seed();
    await syncPurchaseStockAfterEdit(buildTx(state), {
      purchaseOrderId: PO,
      oldWarehouseId: MAIN,
      newWarehouseId: MAIN,
      oldItems: [
        { productId: "p1", quantity: 5, unitPrice: 10, warehouseId: MAIN },
        { productId: "p1", quantity: 4, unitPrice: 10, warehouseId: SECOND },
      ],
      newItems: [
        { productId: "p1", quantity: 7, unitPrice: 10, warehouseId: MAIN },
        { productId: "p1", quantity: 6, unitPrice: 10, warehouseId: SECOND },
      ],
    });

    // The receipt that was here stays in the ledger and is cancelled by a
    // PURCHASE_RETURN_OUT row; the fresh PURCHASE_IN rows are the edit.
    const fresh = state.movements.filter((m) => m.id.startsWith("mv-") && m.movementType === "PURCHASE_IN");
    expect(fresh.map((m) => `${m.warehouseId}:${m.quantity}`).sort()).toEqual([`${MAIN}:7`, `${SECOND}:6`]);
    expect(state.movements.filter((m) => m.movementType === "PURCHASE_RETURN_OUT")).toHaveLength(2);
    expect(state.inventory.find((r) => r.warehouseId === MAIN)!.quantity).toBe(7);
    expect(state.inventory.find((r) => r.warehouseId === SECOND)!.quantity).toBe(6);
  });

  it("a line that names no warehouse still lands in the order's store", async () => {
    const state = seed();
    await syncPurchaseStockAfterEdit(buildTx(state), {
      purchaseOrderId: PO,
      oldWarehouseId: MAIN,
      newWarehouseId: MAIN,
      oldItems: [{ productId: "p1", quantity: 9, unitPrice: 10 }],
      newItems: [{ productId: "p1", quantity: 11, unitPrice: 10 }],
    });

    const fresh = state.movements.filter((m) => m.id.startsWith("mv-") && m.movementType === "PURCHASE_IN");
    expect(fresh).toHaveLength(1);
    expect(fresh[0].warehouseId).toBe(MAIN);
    expect(fresh[0].quantity).toBe(11);
  });

  it("a price-only edit touches no stock", async () => {
    const state = seed();
    const before = state.movements.length;
    await syncPurchaseStockAfterEdit(buildTx(state), {
      purchaseOrderId: PO,
      oldWarehouseId: MAIN,
      newWarehouseId: MAIN,
      oldItems: [
        { productId: "p1", quantity: 5, unitPrice: 10, warehouseId: MAIN },
        { productId: "p1", quantity: 4, unitPrice: 10, warehouseId: SECOND },
      ],
      newItems: [
        { productId: "p1", quantity: 5, unitPrice: 12, warehouseId: MAIN },
        { productId: "p1", quantity: 4, unitPrice: 12, warehouseId: SECOND },
      ],
      refreshPrices: true,
    });
    expect(state.movements).toHaveLength(before);
  });
});

describe("the edit screens read the warehouse off the line", () => {
  const root = path.resolve(__dirname, "../..");

  it("the sales invoice edit writes each line's own warehouse", () => {
    const source = readFileSync(path.join(root, "src/app/api/sales/[id]/route.ts"), "utf8");
    expect(source).toContain("lineWarehouseIds");
    expect(source).toContain("warehouseId: lineWarehouseId");
    // The whole invoice must not be pushed through one warehouse id.
    expect(source).not.toContain("warehouseId: warehouse.id,\n              productId: item.productId");
  });

  it("receiving an existing purchase order splits the receipt by line warehouse", () => {
    const source = readFileSync(path.join(root, "src/app/api/purchases/[id]/route.ts"), "utf8");
    expect(source).toContain("byWarehouse");
    expect(source).toContain("line.warehouseId || mainWarehouse.id");
  });
});
