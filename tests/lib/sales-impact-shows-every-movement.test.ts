import { describe, expect, it } from "vitest";
import { buildSalesImpact, type SalesImpactSnapshot } from "@/lib/sales-impact";

/**
 * المعاينة بتقول كل حركة التنفيذ بيعملها.
 *
 * A trade-in invoice takes the sold item off the shelf, puts the device it took
 * in onto the shelf, raises the customer's debt and takes cash into a box. The
 * preview showed the first and the fourth: the device and the money were missing,
 * so the card described a smaller invoice than the one that would be saved.
 */
const snapshot = (input: {
  debt: number;
  stock: Record<string, { name: string; quantity: number }>;
  treasuries: Record<string, { name: string; balance: number }>;
}): SalesImpactSnapshot => ({
  customerName: "أشرف نور",
  customerDebt: input.debt,
  stock: new Map(Object.entries(input.stock)),
  treasuries: new Map(Object.entries(input.treasuries)),
});

describe("the sale preview", () => {
  const before = snapshot({
    debt: 4500,
    stock: { sold: { name: "حبر كيوسيرا 200 احمر", quantity: 6 } },
    treasuries: { box1: { name: "خزينة جملة قطع غيار", balance: 0 } },
  });
  const after = snapshot({
    debt: 4500,
    stock: {
      sold: { name: "حبر كيوسيرا 200 احمر", quantity: 5 },
      tradeIn: { name: "hp 477 طقم حبر 4 الوان", quantity: 1 },
    },
    treasuries: { box1: { name: "خزينة جملة قطع غيار", balance: 150 } },
  });

  const impact = buildSalesImpact(
    { order: { invoiceNumber: "SO-2026-000104", total: 250, paidAmount: 150 }, before, after },
    [{ productId: "sold", quantity: 1 }],
  );

  const line = (needle: string) => impact.effects.find((effect) => effect.label.includes(needle));

  it("shows the sold item coming off the shelf", () => {
    expect(line("حبر كيوسيرا")).toMatchObject({ before: 6, after: 5 });
  });

  it("shows the device it took in going onto the shelf", () => {
    // It exists only after the create, so its "before" is zero.
    expect(line("hp 477")).toMatchObject({ before: 0, after: 1 });
  });

  it("shows the cash and the box it went into", () => {
    expect(line("الخزينة")).toMatchObject({ before: 0, after: 150 });
  });

  it("shows the customer's debt", () => {
    expect(line("مديونية العميل")).toMatchObject({ before: 4500, after: 4500 });
  });

  it("reads the trade-in rows the save wrote, so a device can never be left out", () => {
    const fs = require("node:fs") as typeof import("node:fs");
    const route = fs.readFileSync("src/app/api/sales/route.ts", "utf8");
    expect(route).toContain("await tx.tradeInItem.findMany({ where: { salesOrderId: order.id }");
    expect(route).toContain("...tradeInIds.map((productId) => ({ productId, quantity: 0 }))");
  });
});
