import { describe, expect, it } from "vitest";
import { computePurchaseTotals, PurchasePricingError, purchaseCostOfGoodsSold } from "@/lib/purchase-pricing";
import { buildSupplierStatement, type PurchaseOrderLite } from "@/lib/supplier-statement";

describe("computePurchaseTotals", () => {
  it("fixed amount discount reduces the net total; shipping is only in total cost", () => {
    const t = computePurchaseTotals({ subtotal: 27500, discountType: "AMOUNT", discountValue: 5500, shippingCost: 1200 });
    expect(t).toMatchObject({ discountAmount: 5500, netTotal: 22000, shippingCost: 1200, totalCost: 23200 });
  });
  it("percentage discount", () => {
    const t = computePurchaseTotals({ subtotal: 27500, discountType: "PERCENT", discountValue: 20, shippingCost: 0 });
    expect(t).toMatchObject({ discountAmount: 5500, netTotal: 22000, totalCost: 22000 });
  });
  it("no discount and no shipping leaves totals unchanged", () => {
    expect(computePurchaseTotals({ subtotal: 100 })).toMatchObject({ discountType: null, discountAmount: 0, netTotal: 100, totalCost: 100 });
  });
  it("allows a discount equal to the subtotal (fixed and 100%)", () => {
    expect(computePurchaseTotals({ subtotal: 100, discountType: "AMOUNT", discountValue: 100 }))
      .toMatchObject({ discountAmount: 100, netTotal: 0, totalCost: 0 });
    expect(computePurchaseTotals({ subtotal: 100, discountType: "PERCENT", discountValue: 100 }))
      .toMatchObject({ discountAmount: 100, netTotal: 0, totalCost: 0 });
  });
  it("rounds subtotal, discount, shipping, and total to two decimals", () => {
    const t = computePurchaseTotals({ subtotal: 10.005, discountType: "PERCENT", discountValue: 33.333, shippingCost: 0.005 });
    expect(t).toMatchObject({ subtotal: 10.01, discountAmount: 3.34, netTotal: 6.67, shippingCost: 0.01, totalCost: 6.68 });
  });
  it("rejects bad values", () => {
    expect(() => computePurchaseTotals({ subtotal: 100, discountType: "AMOUNT", discountValue: 101 })).toThrow(PurchasePricingError);
    expect(() => computePurchaseTotals({ subtotal: 100, discountType: "PERCENT", discountValue: 101 })).toThrow(PurchasePricingError);
    expect(() => computePurchaseTotals({ subtotal: 100, discountType: "AMOUNT", discountValue: -1 })).toThrow(PurchasePricingError);
    expect(() => computePurchaseTotals({ subtotal: 100, shippingCost: -5 })).toThrow(PurchasePricingError);
    expect(() => computePurchaseTotals({ subtotal: 100, discountType: "X", discountValue: 5 })).toThrow(PurchasePricingError);
  });
});

describe("purchase cost of goods sold", () => {
  it("adds shipping once to net purchase value and excludes drafts and cancelled orders", () => {
    expect(purchaseCostOfGoodsSold([
      { status: "RECEIVED", total: 100, shippingCost: 12 },
      { status: "ORDERED", total: 50, shippingCost: 5 },
      { status: "DRAFT", total: 999, shippingCost: 99 },
      { status: "CANCELLED", total: 999, shippingCost: 99 },
    ])).toBe(167);
  });
});

describe("supplier statement with a discounted invoice", () => {
  it("balance uses the net total, shipping never appears", () => {
    const o: PurchaseOrderLite = {
      id: "po1", supplierId: "s1", status: "RECEIVED", total: 22000, discountAmount: 5500,
      orderDate: "2026-12-01", createdAt: "2026-12-01T10:00:00.000Z", paymentMethod: "CREDIT", paidAmount: 0,
    };
    const st = buildSupplierStatement("s1", [o], [], undefined, [
      { id: "p1", supplierId: "s1", amount: 5000, paymentDate: "2026-12-02", paymentMethod: "CASH" } as never,
    ]);
    expect(st.totalPurchases).toBe(22000);
    expect(st.balance).toBe(17000);
  });
});
