import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTradeInItems, parseTradeIns, removeTradeInItems } from "@/lib/trade-in-items";
import { displayOrderReference } from "@/lib/order-reference";

describe("QA Round 9 fixes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("R9-3: displayOrderReference formats SO-XXXXXXXX matching sales page", () => {
    expect(displayOrderReference("cmxa7k9h1234k36wuty1", "SO")).toBe("SO-K36WUTY1");
    expect(displayOrderReference("po_abcdef12", "PO")).toBe("PO-ABCDEF12");
  });

  it("R9-5: parseTradeIns accepts existing productId even without free-text name", () => {
    const parsed = parseTradeIns([
      {
        productId: "prod_1",
        quantity: 2,
        value: 500,
        condition: "good",
        notes: "ملاحظة استبدال",
      },
    ]);
    expect(parsed).toEqual([
      {
        productId: "prod_1",
        name: "",
        brand: null,
        condition: "good",
        quantity: 2,
        value: 500,
        serialNumber: null,
        notes: "ملاحظة استبدال",
      },
    ]);
  });

  it("R9-5: createTradeInItems reuses selected catalog product and records a SALE_RETURN_IN movement", async () => {
    const tx = {
      product: {
        findUnique: vi.fn().mockResolvedValue({ id: "prod_1", name: "Ricoh MP 2011" }),
        create: vi.fn(),
        deleteMany: vi.fn(),
      },
      warehouseInventory: { upsert: vi.fn() },
      stockMovement: { create: vi.fn() },
      tradeInItem: { create: vi.fn(), findMany: vi.fn(), deleteMany: vi.fn() },
    };

    const total = await createTradeInItems({
      tx: tx as never,
      orderId: "so_1",
      companyId: "c1",
      warehouseId: "wh_1",
      orderType: "MACHINE_SALE",
      items: [{ productId: "prod_1", name: "", quantity: 2, value: 450 }],
    });

    expect(total).toBe(900);
    expect(tx.product.create).not.toHaveBeenCalled();
    expect(tx.warehouseInventory.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { warehouseId_productId: { warehouseId: "wh_1", productId: "prod_1" } },
        update: { quantity: { increment: 2 } },
      }),
    );
    expect(tx.stockMovement.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          productId: "prod_1",
          quantity: 2,
          movementType: "SALE_RETURN_IN",
          referenceId: "so_1",
        }),
      }),
    );
    expect(tx.tradeInItem.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          salesOrderId: "so_1",
          productId: "prod_1",
          quantity: 2,
          unitValue: 450,
        }),
      }),
    );
  });

  it("R9-5: removeTradeInItems only deletes isTradeIn=true products and never catalog products", async () => {
    const tx = {
      tradeInItem: {
        findMany: vi.fn().mockResolvedValue([{ productId: "prod_catalog_1" }]),
        deleteMany: vi.fn(),
      },
      returnTransaction: { findMany: vi.fn().mockResolvedValue([]) },
      stockMovement: { findMany: vi.fn().mockResolvedValue([]) },
      salesOrderItem: { findMany: vi.fn().mockResolvedValue([]) },
      product: { deleteMany: vi.fn() },
    };

    await removeTradeInItems(tx as never, "so_1");
    expect(tx.product.deleteMany).toHaveBeenCalledWith({
      where: { id: { in: ["prod_catalog_1"] }, isTradeIn: true },
    });
  });
});
