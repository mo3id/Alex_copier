import { describe, expect, it } from "vitest";
import { purchaseOrderTotals } from "@/lib/purchase-order-preview";

describe("purchaseOrderTotals", () => {
  it("does not add money for a line that names no product", () => {
    // The screen showed «عدد الأصناف: 0» next to «الإجمالي: 10,000»: the count
    // skipped the line, the money did not.
    const totals = purchaseOrderTotals([{ productId: "", quantity: "2", unitPrice: "5000" }]);
    expect(totals.itemsCount).toBe(0);
    expect(totals.grandTotal).toBe(0);
  });

  it("adds up the lines that do name a product", () => {
    const totals = purchaseOrderTotals([
      { productId: "p1", quantity: "2", unitPrice: "5000" },
      { productId: "p2", quantity: "1", unitPrice: "250" },
      { productId: "", quantity: "3", unitPrice: "100" },
    ]);
    expect(totals.itemsCount).toBe(2);
    expect(totals.grandTotal).toBe(10250);
  });

  it("ignores a half-typed line", () => {
    expect(purchaseOrderTotals([{ productId: "p1", quantity: "", unitPrice: "100" }]).grandTotal).toBe(0);
    expect(purchaseOrderTotals([{ productId: "p1", quantity: "0", unitPrice: "100" }]).grandTotal).toBe(0);
  });
});
