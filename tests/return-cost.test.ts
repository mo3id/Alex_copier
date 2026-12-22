import { describe, expect, it } from "vitest";
import {
  ReturnCostUnresolvedError,
  assertReturnWithinSold,
  resolvePurchaseReturnCost,
  purchaseReturnJournalSplit,
  resolveSalesReturnCost,
} from "@/lib/return-cost";

/**
 * The cost a return reverses.
 *
 * A sale takes the goods out of inventory at a cost and posts it to cost of
 * goods sold; the return has to put that same cost back. Reading today's
 * purchase price instead credited 500 of inventory for a unit the sale had
 * taken out at 150, which is profit that never happened.
 */

type Line = { productId: string; quantity: number; unitCost: number | null };

function makeTx(opts: {
  productPrice?: number;
  lines?: Line[];
  cogsNet?: number | null;
  approvedReturns?: { productId: string; quantity: number }[];
}) {
  const lines = opts.lines ?? [];
  const approved = opts.approvedReturns ?? [];
  return {
    product: {
      findUnique: async () => ({ purchasePrice: opts.productPrice ?? 0 }),
    },
    salesOrderItem: {
      findMany: async ({ where }: any) =>
        lines.filter((line) => !where?.productId || line.productId === where.productId),
    },
    purchaseOrderItem: {
      findMany: async () => lines.map((l) => ({ unitCost: l.unitCost, unitPrice: l.unitCost })),
    },
    accountingRoleMap: { findUnique: async () => null },
    account: { findFirst: async () => ({ id: "acc-cogs" }) },
    journalEntryItem: {
      findMany: async () =>
        opts.cogsNet === null || opts.cogsNet === undefined
          ? []
          : [{ debit: opts.cogsNet, credit: 0 }],
    },
    returnTransaction: {
      findMany: async () => approved,
    },
  };
}

describe("resolveSalesReturnCost", () => {
  it("reverses the cost stored on the invoice line, not the current purchase price", async () => {
    const tx = makeTx({
      productPrice: 500,
      lines: [{ productId: "p1", quantity: 1, unitCost: 150 }],
      cogsNet: 150,
    });
    const basis = await resolveSalesReturnCost(tx as never, {
      companyId: "c1",
      salesOrderId: "so-1",
      productId: "p1",
      quantity: 1,
    });
    expect(basis).toEqual({ unitCost: 150, source: "line" });
  });

  it("uses the posted cost of a single-line invoice that has no stored line cost", async () => {
    const tx = makeTx({
      productPrice: 500,
      lines: [{ productId: "p1", quantity: 2, unitCost: null }],
      cogsNet: 300,
    });
    const basis = await resolveSalesReturnCost(tx as never, {
      companyId: "c1",
      salesOrderId: "so-1",
      productId: "p1",
      quantity: 1,
    });
    expect(basis).toEqual({ unitCost: 150, source: "single-line-invoice" });
  });

  it("refuses a multi-line invoice whose lines carry no cost instead of guessing", async () => {
    const tx = makeTx({
      productPrice: 500,
      lines: [
        { productId: "p1", quantity: 1, unitCost: null },
        { productId: "p2", quantity: 1, unitCost: null },
      ],
      cogsNet: 650,
    });
    await expect(
      resolveSalesReturnCost(tx as never, {
        companyId: "c1",
        salesOrderId: "so-1",
        productId: "p1",
        quantity: 1,
      }),
    ).rejects.toBeInstanceOf(ReturnCostUnresolvedError);
  });

  it("refuses when the same product carries two different stored costs", async () => {
    const tx = makeTx({
      lines: [
        { productId: "p1", quantity: 1, unitCost: 150 },
        { productId: "p1", quantity: 1, unitCost: 180 },
      ],
    });
    await expect(
      resolveSalesReturnCost(tx as never, {
        companyId: "c1",
        salesOrderId: "so-1",
        productId: "p1",
        quantity: 1,
      }),
    ).rejects.toBeInstanceOf(ReturnCostUnresolvedError);
  });

  it("keeps the product purchase price for a return that has no invoice behind it", async () => {
    const tx = makeTx({ productPrice: 500 });
    const basis = await resolveSalesReturnCost(tx as never, {
      companyId: "c1",
      salesOrderId: null,
      productId: "p1",
      quantity: 1,
    });
    expect(basis).toEqual({ unitCost: 500, source: "standalone" });
  });
});

describe("assertReturnWithinSold", () => {
  it("allows two partial returns that stay inside the sold quantity", async () => {
    const tx = makeTx({
      lines: [{ productId: "p1", quantity: 5, unitCost: 150 }],
      approvedReturns: [{ productId: "p1", quantity: 2 }],
    });
    await expect(
      assertReturnWithinSold(tx as never, {
        salesOrderId: "so-1",
        productId: "p1",
        quantity: 3,
        unitCost: 150,
      }),
    ).resolves.toBeUndefined();
  });

  it("refuses a third return that exceeds what is left", async () => {
    const tx = makeTx({
      lines: [{ productId: "p1", quantity: 5, unitCost: 150 }],
      approvedReturns: [
        { productId: "p1", quantity: 2 },
        { productId: "p1", quantity: 2 },
      ],
    });
    await expect(
      assertReturnWithinSold(tx as never, {
        salesOrderId: "so-1",
        productId: "p1",
        quantity: 2,
        unitCost: 150,
      }),
    ).rejects.toBeInstanceOf(ReturnCostUnresolvedError);
  });
});

describe("resolvePurchaseReturnCost", () => {
  it("takes the received cost from the purchase order line", async () => {
    const tx = makeTx({ productPrice: 900, lines: [{ productId: "p1", quantity: 2, unitCost: 400 }] });
    const basis = await resolvePurchaseReturnCost(tx as never, {
      purchaseOrderId: "po-1",
      productId: "p1",
      quantity: 1,
    });
    expect(basis).toEqual({ unitCost: 400, source: "line" });
  });
});

describe("purchaseReturnJournalSplit", () => {
  it("relieves inventory at the received cost and credits the price difference when the return is above it", () => {
    const lines = purchaseReturnJournalSplit({
      total: 500,
      refundToDebt: 500,
      refundCash: 0,
      inventoryCost: 400,
    });
    expect(lines).toEqual([
      { role: "SUPPLIER_PAYABLE", debit: 500 },
      { role: "INVENTORY", credit: 400 },
      { role: "PURCHASE_VARIANCE", credit: 100 },
    ]);
    const debit = lines.reduce((sum, l) => sum + (l.debit ?? 0), 0);
    const credit = lines.reduce((sum, l) => sum + (l.credit ?? 0), 0);
    expect(debit).toBe(credit);
  });

  it("debits the price difference when the return is below the received cost", () => {
    const lines = purchaseReturnJournalSplit({
      total: 350,
      refundToDebt: 200,
      refundCash: 150,
      inventoryCost: 400,
    });
    expect(lines).toEqual([
      { role: "SUPPLIER_PAYABLE", debit: 200 },
      { role: "CASH", debit: 150 },
      { role: "INVENTORY", credit: 400 },
      { role: "PURCHASE_VARIANCE", debit: 50 },
    ]);
    const debit = lines.reduce((sum, l) => sum + (l.debit ?? 0), 0);
    const credit = lines.reduce((sum, l) => sum + (l.credit ?? 0), 0);
    expect(debit).toBe(credit);
  });

  it("keeps inventory exactly at quantity times received cost", () => {
    const quantity = 3;
    const receivedUnitCost = 400;
    const lines = purchaseReturnJournalSplit({
      total: 1_500,
      refundToDebt: 1_500,
      refundCash: 0,
      inventoryCost: quantity * receivedUnitCost,
    });
    const inventoryLine = lines.find((l) => l.role === "INVENTORY");
    expect(inventoryLine?.credit).toBe(quantity * receivedUnitCost);
  });
});
