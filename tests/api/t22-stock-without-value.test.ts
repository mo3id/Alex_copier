import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * ت22 — stock exists with no book value: six units of a cartridge sat on the
 * shelf with a cost price and no journal line anywhere. The company that holds
 * them is waiting for its opening data, so nothing is posted for it; what the
 * system gets is a guard (no stock without a value behind it) and this report,
 * which names every item that is on a shelf with nothing in the books.
 */

const mocks = vi.hoisted(() => ({
  prisma: {
    warehouseInventory: { findMany: vi.fn() },
    stockMovement: { findMany: vi.fn() },
    journalEntry: { findMany: vi.fn() },
    openingBalanceLine: { findMany: vi.fn() },
  },
}));

vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/auth-helpers", () => ({ requirePageAccess: vi.fn(), requireAuth: vi.fn() }));

import { loadStockWithoutValue } from "@/lib/reports";

const stockRow = (overrides: Record<string, unknown> = {}) => ({
  id: "wi1",
  productId: "prod-cartridge",
  warehouseId: "w1",
  quantity: 6,
  product: { name: "حبر كيوسيرا 200جرام احمر", sku: "K-200", purchasePrice: 2400 },
  warehouse: { name: "المستودع الرئيسي", company: { id: "c1", name: "Jumla Parts", nameAr: "شركة جملة قطع غيار" } },
  ...overrides,
});

describe("loadStockWithoutValue", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.prisma.warehouseInventory.findMany.mockResolvedValue([stockRow()]);
    mocks.prisma.stockMovement.findMany.mockResolvedValue([
      { productId: "prod-cartridge", movementType: "OPENING_IN", purchaseOrderId: null, referenceId: null },
    ]);
    mocks.prisma.journalEntry.findMany.mockResolvedValue([]);
    mocks.prisma.openingBalanceLine.findMany.mockResolvedValue([]);
  });

  it("names an opening quantity that no entry covers", async () => {
    const rows = await loadStockWithoutValue("c1");

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      productName: "حبر كيوسيرا 200جرام احمر",
      companyName: "شركة جملة قطع غيار",
      quantity: 6,
      unitCost: 2400,
      value: 14400,
      reason: "no-entry",
    });
  });

  it("clears the item once its opening entry is posted", async () => {
    // The loader asks for every opening and purchase entry in one query and
    // reads each row's own referenceType, so the mock answers rows, not a filter.
    mocks.prisma.journalEntry.findMany.mockResolvedValue([
      { referenceType: "PRODUCT_OPENING_STOCK", referenceId: "prod-cartridge" },
    ]);

    expect(await loadStockWithoutValue("c1")).toEqual([]);
  });

  it("clears the item once the opening-balances screen carries its stock line", async () => {
    mocks.prisma.openingBalanceLine.findMany.mockResolvedValue([{ refId: "prod-cartridge" }]);
    expect(await loadStockWithoutValue("c1")).toEqual([]);
  });

  it("flags an item with no cost price even when its movement posted", async () => {
    mocks.prisma.warehouseInventory.findMany.mockResolvedValue([
      stockRow({ product: { name: "صنف بلا سعر", sku: null, purchasePrice: 0 } }),
    ]);

    const rows = await loadStockWithoutValue("c1");
    expect(rows[0]).toMatchObject({ reason: "no-cost", value: 0 });
  });

  it("flags a shelf with quantity and no movement at all", async () => {
    mocks.prisma.stockMovement.findMany.mockResolvedValue([]);
    const rows = await loadStockWithoutValue("c1");
    expect(rows[0]).toMatchObject({ reason: "no-movement" });
  });

  it("does not flag a purchase whose invoice posted its entry", async () => {
    mocks.prisma.stockMovement.findMany.mockResolvedValue([
      { productId: "prod-cartridge", movementType: "PURCHASE_IN", purchaseOrderId: "po1", referenceId: "po1" },
    ]);
    mocks.prisma.journalEntry.findMany.mockResolvedValue([
      { referenceType: "PurchaseOrder", referenceId: "po1" },
    ]);

    expect(await loadStockWithoutValue("c1")).toEqual([]);
  });
});
