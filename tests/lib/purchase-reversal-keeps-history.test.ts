import { describe, expect, it, vi } from "vitest";

/**
 * Defect 9: cancelling a received purchase order deleted the PURCHASE_IN
 * movement and wrote a positive ADJUSTMENT in its place. The receipt vanished
 * from the ledger, the replacement row read as an adjustment nobody made, and
 * the movements could no longer explain the balance.
 *
 * Momen's rule: the original stays, a PURCHASE_RETURN_OUT row of the same
 * quantity cancels it and points back at it, the balance comes back to where it
 * was, and the signed ledger adds up to the balance.
 */

import { reversePurchaseFromStock, signedStockQuantity } from "@/lib/stock-movement-helper";

function makeTx(quantity = 3) {
  const movements: Record<string, unknown>[] = [];
  const inventory = { quantity: quantity };
  const tx = {
    stockMovement: {
      findMany: vi.fn(async (args: { where: Record<string, unknown> }) => {
        if (args.where.reversesMovementId !== undefined) {
          return movements
            .filter((m) => m.reversesMovementId)
            .map((m) => ({ reversesMovementId: m.reversesMovementId }));
        }
        return [
          {
            id: "mv-1",
            warehouseId: "wh-1",
            productId: "product-1",
            quantity,
            movementType: "PURCHASE_IN",
            notes: "[prevPrice:null]",
            product: { name: "ماكينة 2011" },
            warehouse: { name: "شركة جملة آلات" },
          },
        ];
      }),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        movements.push(data);
        return data;
      }),
      deleteMany: vi.fn(),
    },
    warehouseInventory: {
      findUnique: vi.fn(async () => ({ quantity: inventory.quantity })),
      update: vi.fn(async ({ data }: { data: { quantity: number } }) => {
        inventory.quantity = data.quantity;
      }),
    },
    product: { update: vi.fn() },
    purchaseOrderItem: { findFirst: vi.fn(async () => null) },
  };
  return { tx, movements, inventory };
}

describe("cancelling a purchase receipt keeps the receipt and adds a reversal", () => {
  it("never deletes the original PURCHASE_IN movement", async () => {
    const { tx } = makeTx();

    await reversePurchaseFromStock(tx as never, "po-1", "PO-2026-000001");

    expect(tx.stockMovement.deleteMany).not.toHaveBeenCalled();
  });

  it("writes a PURCHASE_RETURN_OUT row that points at the receipt it cancels", async () => {
    const { tx, movements } = makeTx();

    await reversePurchaseFromStock(tx as never, "po-1", "PO-2026-000001");

    expect(movements).toHaveLength(1);
    expect(movements[0].movementType).toBe("PURCHASE_RETURN_OUT");
    expect(movements[0].reversesMovementId).toBe("mv-1");
    expect(movements[0].quantity).toBe(3);
    expect(String(movements[0].notes)).toContain("PO-2026-000001");
  });

  it("brings the balance back and the signed ledger equals it", async () => {
    const { tx, movements, inventory } = makeTx(3);

    await reversePurchaseFromStock(tx as never, "po-1", "PO-2026-000001");

    expect(inventory.quantity).toBe(0);
    const received = 3;
    const signed = received + movements.reduce(
      (sum, m) => sum + signedStockQuantity(String(m.movementType), Number(m.quantity)),
      0,
    );
    expect(signed).toBe(inventory.quantity);
  });

  it("does not reverse the same receipt twice", async () => {
    const { tx, movements, inventory } = makeTx(3);
    await reversePurchaseFromStock(tx as never, "po-1", "PO-2026-000001");

    await reversePurchaseFromStock(tx as never, "po-1", "PO-2026-000001");

    expect(movements).toHaveLength(1);
    expect(inventory.quantity).toBe(0);
  });
});

describe("signedStockQuantity", () => {
  it("adds incoming types and subtracts outgoing ones", () => {
    expect(signedStockQuantity("PURCHASE_IN", 3)).toBe(3);
    expect(signedStockQuantity("SALE_RETURN_IN", 2)).toBe(2);
    expect(signedStockQuantity("PURCHASE_RETURN_OUT", 3)).toBe(-3);
    expect(signedStockQuantity("SALE_OUT", 1)).toBe(-1);
  });
});
