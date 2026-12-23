import { describe, expect, it } from "vitest";
import { buildReturnLinesFromInvoice } from "@/lib/return-lines";

/**
 * ت6: choosing the invoice in the return dialog did not fill the items — the
 * dialog dropped back to one empty row, so every line had to be added by hand
 * and its product picked again from the full catalogue.
 */
describe("buildReturnLinesFromInvoice", () => {
  const items = [
    { id: "i1", productId: "p1", unitPrice: 8500, availableQuantity: 3 },
    { id: "i2", productId: "p2", unitPrice: 9500, availableQuantity: 0 },
    { id: "i3", productId: "p3", unitPrice: 2750, availableQuantity: 1 },
  ];

  it("fills one row per returnable item of the invoice", () => {
    const rows = buildReturnLinesFromInvoice(items, (item) => item.unitPrice);
    expect(rows).toEqual([
      { productId: "p1", quantity: "", unitPrice: "8500" },
      { productId: "p3", quantity: "", unitPrice: "2750" },
    ]);
  });

  it("leaves the quantity empty so a save cannot return the whole invoice", () => {
    const rows = buildReturnLinesFromInvoice(items, (item) => item.unitPrice);
    expect(rows.every((row) => row.quantity === "")).toBe(true);
  });

  it("uses the value the invoice line is actually worth, discounts and tax included", () => {
    const rows = buildReturnLinesFromInvoice(items, (item) => (item.id === "i1" ? 7905.5 : null));
    expect(rows[0].unitPrice).toBe("7905.5");
    // No computed value: the line's own price is the fallback, never a blank.
    expect(rows[1].unitPrice).toBe("2750");
  });

  it("returns nothing when the invoice has no returnable item left", () => {
    expect(buildReturnLinesFromInvoice([], () => 0)).toEqual([]);
    expect(buildReturnLinesFromInvoice(null, () => 0)).toEqual([]);
    expect(buildReturnLinesFromInvoice([{ id: "x", productId: "px", unitPrice: 10, availableQuantity: 0 }], () => 10)).toEqual([]);
  });
});
