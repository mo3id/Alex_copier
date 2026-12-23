import { describe, expect, it, vi, beforeEach } from "vitest";

/**
 * ت4 — inventory valuation and cost of sale were inconsistent: a receipt
 * posted the invoice net plus shipping into 1200, while the item's own cost was
 * overwritten with the bare line price. The shelf was therefore never worth
 * what the ledger said.
 *
 * Two rules fix it: the value a receipt posts is spread over the items that
 * arrived (discount and shipping included), and the item's cost becomes the
 * average of what was on the shelf and what just arrived.
 */

const mocks = vi.hoisted(() => {
  const tx = {
    warehouseInventory: { findMany: vi.fn(), findUnique: vi.fn(), update: vi.fn(), create: vi.fn() },
    product: { findMany: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
    stockMovement: { create: vi.fn() },
  };
  return { tx };
});

vi.mock("@/lib/prisma", () => ({ prisma: { $transaction: vi.fn() } }));

import { landedCostByProduct, weightedAverageCost } from "@/lib/purchase-landed-cost";
import { receivePurchaseIntoStock } from "@/lib/stock-movement-helper";

describe("landedCostByProduct", () => {
  it("spreads the invoice discount and the shipping over the lines by value", () => {
    const landed = landedCostByProduct(
      [{ productId: "p1", quantity: 10, unitPrice: 100 }],
      { discountAmount: 100, shippingCost: 50 },
    );

    // 1000 gross − 100 discount = 900 net, + 50 shipping = 950 posted.
    expect(landed.get("p1")).toEqual({ value: 950, quantity: 10, unitCost: 95 });
  });

  it("gives each item its share when an invoice carries several", () => {
    const landed = landedCostByProduct(
      [
        { productId: "p1", quantity: 1, unitPrice: 600 },
        { productId: "p2", quantity: 1, unitPrice: 400 },
      ],
      { shippingCost: 100 },
    );

    // Shipping follows value: 60 to the 600 line, 40 to the 400 line.
    expect(landed.get("p1")?.value).toBe(660);
    expect(landed.get("p2")?.value).toBe(440);
    expect((landed.get("p1")?.value ?? 0) + (landed.get("p2")?.value ?? 0)).toBe(1100);
  });

  it("adds two lines of the same item into one cost", () => {
    const landed = landedCostByProduct(
      [
        { productId: "p1", quantity: 2, unitPrice: 100 },
        { productId: "p1", quantity: 2, unitPrice: 200 },
      ],
      { shippingCost: 0 },
    );

    expect(landed.get("p1")).toEqual({ value: 600, quantity: 4, unitCost: 150 });
  });

  it("never carries a negative cost when the discount exceeds the invoice", () => {
    const landed = landedCostByProduct(
      [{ productId: "p1", quantity: 1, unitPrice: 100 }],
      { discountAmount: 500, shippingCost: 0 },
    );

    expect(landed.get("p1")?.value).toBe(0);
  });
});

describe("weightedAverageCost", () => {
  it("averages what was on the shelf with what just arrived", () => {
    expect(weightedAverageCost({ priorQuantity: 10, priorUnitCost: 100, receivedQuantity: 10, receivedValue: 1200 })).toBe(110);
  });

  it("takes the received cost when the shelf was empty or negative", () => {
    expect(weightedAverageCost({ priorQuantity: 0, priorUnitCost: 100, receivedQuantity: 5, receivedValue: 500 })).toBe(100);
    expect(weightedAverageCost({ priorQuantity: -3, priorUnitCost: 100, receivedQuantity: 3, receivedValue: 300 })).toBe(100);
  });
});

describe("receivePurchaseIntoStock — the shelf carries the posted cost", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.tx.warehouseInventory.findMany.mockResolvedValue([{ productId: "p1", quantity: 10 }]);
    mocks.tx.product.findMany.mockResolvedValue([{ id: "p1", purchasePrice: 100 }]);
    mocks.tx.warehouseInventory.update.mockResolvedValue({});
    mocks.tx.warehouseInventory.create.mockResolvedValue({});
    mocks.tx.stockMovement.create.mockResolvedValue({});
    mocks.tx.product.update.mockResolvedValue({});
  });

  it("sets the item's cost to the average of the posted receipt and what was there", async () => {
    await receivePurchaseIntoStock(mocks.tx as never, {
      purchaseOrderId: "po1",
      warehouseId: "w1",
      items: [{ productId: "p1", quantity: 10, unitPrice: 120 }],
      landedCostByProduct: new Map([["p1", { value: 1250, quantity: 10, unitCost: 125 }]]),
    });

    // 10 on the shelf at 100 (1,000) + 1,250 received = 2,250 over 20 units.
    expect(mocks.tx.product.update).toHaveBeenCalledWith({
      where: { id: "p1" },
      data: { purchasePrice: 112.5 },
    });
  });

  it("keeps the old behaviour when the caller has no posted value to give", async () => {
    await receivePurchaseIntoStock(mocks.tx as never, {
      purchaseOrderId: "po1",
      warehouseId: "w1",
      items: [{ productId: "p1", quantity: 2, unitPrice: 300 }],
    });

    expect(mocks.tx.product.update).toHaveBeenCalledWith({ where: { id: "p1" }, data: { purchasePrice: 300 } });
  });
});
