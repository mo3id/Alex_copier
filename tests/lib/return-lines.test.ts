import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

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

/**
 * The first version of this fix built the rows correctly and then never called
 * the builder: the screen kept resetting to one empty row with quantity 1, and
 * the unit tests passed because they only exercised the helper. This block
 * reads the screen itself, so a fix that is not wired in fails here.
 */
describe("ت6 — the return dialog actually uses the rows", () => {
  const source = fs.readFileSync(
    path.join(process.cwd(), "src", "app", "(dashboard)", "returns", "page.tsx"),
    "utf8",
  );

  const handler = (() => {
    const start = source.indexOf("const handleInvoiceChange");
    expect(start, "handleInvoiceChange is gone").toBeGreaterThanOrEqual(0);
    const end = source.indexOf("const selectedInvoice", start);
    return source.slice(start, end === -1 ? start + 1200 : end);
  })();

  it("builds the rows from the chosen invoice", () => {
    expect(handler).toContain("buildReturnLinesFromInvoice(");
    expect(handler).toContain("invoice?.items");
  });

  it("never leaves the single prefilled row the defect showed", () => {
    // The old handler was exactly this line: one row, no product, quantity 1.
    expect(handler).not.toContain('quantity: "1"');
  });

  it("still gives an empty product row when the invoice has nothing returnable", () => {
    expect(handler).toContain('productId: "", quantity: ""');
  });
});
