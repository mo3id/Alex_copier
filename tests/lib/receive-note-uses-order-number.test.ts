import { describe, expect, it, vi } from "vitest";

/**
 * Defect 10: the stock movement a receipt writes said
 * «استلام أمر شراء cmxw5s5m4000308l2rnwxo40c» — the internal id, not the number
 * the accountant reads on the paper and in the list. The journal had the same
 * bug and was fixed earlier; the stock ledger was missed.
 */

import { receivePurchaseIntoStock } from "@/lib/stock-movement-helper";

function makeTx() {
  const movements: Record<string, unknown>[] = [];
  const tx = {
    warehouseInventory: {
      findUnique: vi.fn(async () => null),
      findMany: vi.fn(async () => []),
      create: vi.fn(async () => ({})),
      update: vi.fn(async () => ({})),
      upsert: vi.fn(async () => ({})),
    },
    stockMovement: { create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => { movements.push(data); return data; }) },
    product: { update: vi.fn(), findMany: vi.fn(async () => [{ id: "p1", name: "ماكينة 2011" }]) },
    purchaseOrderItem: { findFirst: vi.fn(async () => null) },
  };
  return { tx, movements };
}

const base = {
  purchaseOrderId: "cmxw5s5m4000308l2rnwxo40c",
  warehouseId: "wh-1",
  items: [{ productId: "p1", quantity: 2, unitPrice: 400 }],
};

describe("the receipt note reads like the invoice, not like a database id", () => {
  it("uses the purchase order number when the caller passes one", async () => {
    const { tx, movements } = makeTx();

    await receivePurchaseIntoStock(tx as never, { ...base, orderLabel: "PO-2026-000001" });

    expect(String(movements[0].notes)).toContain("PO-2026-000001");
    expect(String(movements[0].notes)).not.toContain("cmxw5s5m4");
  });

  it("falls back to a short reference, never the whole id", async () => {
    const { tx, movements } = makeTx();

    await receivePurchaseIntoStock(tx as never, base);

    expect(String(movements[0].notes)).toContain("استلام أمر شراء cmxw5s5m");
    expect(String(movements[0].notes)).not.toContain("cmxw5s5m4000308l2rnwxo40c");
  });

  it("keeps an explicit note when the caller writes one", async () => {
    const { tx, movements } = makeTx();

    await receivePurchaseIntoStock(tx as never, { ...base, notes: "استلام يدوي من المورد" });

    expect(String(movements[0].notes)).toContain("استلام يدوي من المورد");
  });
});
