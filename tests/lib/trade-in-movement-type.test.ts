import { describe, expect, it, vi } from "vitest";

/**
 * Defect 7b: a customer's returned item on a trade-in invoice was written to
 * the stock ledger as PURCHASE_IN ("وارد شراء"). The rest of the system already
 * books customer returns as SALE_RETURN_IN (src/app/api/returns/[id]/route.ts),
 * so the same physical event had two different names depending on which screen
 * produced it, and the stock ledger showed a purchase that never happened.
 *
 * The enum already carries SALE_RETURN_IN, so no migration is needed.
 */

import { createTradeInItems } from "@/lib/trade-in-items";

function makeTx() {
  const created: Record<string, unknown>[] = [];
  const tx = {
    product: {
      findUnique: vi.fn(async () => ({ id: "product-1", name: "ماكينة 2011" })),
      create: vi.fn(),
    },
    warehouseInventory: { upsert: vi.fn(async () => ({})) },
    stockMovement: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        created.push(data);
        return data;
      }),
    },
    tradeInItem: { create: vi.fn(async () => ({})) },
  };
  return { tx, created };
}

const args = {
  orderId: "order-1",
  companyId: "company1",
  warehouseId: "wh-1",
  orderType: "MACHINE_SALE" as const,
  items: [{ productId: "product-1", name: "ماكينة 2011", quantity: 1, value: 300 }],
};

describe("a customer's returned item is booked as a sales return, not a purchase", () => {
  it("writes SALE_RETURN_IN to the stock ledger", async () => {
    const { tx, created } = makeTx();

    await createTradeInItems({ ...args, tx: tx as never });

    expect(created).toHaveLength(1);
    expect(created[0].movementType).toBe("SALE_RETURN_IN");
  });

  it("keeps the invoice reference and the serial in the movement", async () => {
    const { tx, created } = makeTx();

    await createTradeInItems({
      ...args,
      tx: tx as never,
      items: [{ productId: "product-1", name: "ماكينة 2011", quantity: 1, value: 300, serialNumber: "SN-9" }],
    });

    expect(created[0].referenceId).toBe("order-1");
    expect(String(created[0].notes)).toContain("SN-9");
  });
});
