import { describe, expect, it } from "vitest";
import { returnValueForLine } from "@/lib/sales-return-value";

const order = (overrides: Partial<Parameters<typeof returnValueForLine>[0]> = {}) => ({
  discount: 100,
  discountType: "FIXED",
  taxRate: 14,
  items: [
    { id: "a", quantity: 2, unitPrice: 500, discount: 0 },
    { id: "b", quantity: 1, unitPrice: 200, discount: 0 },
  ],
  ...overrides,
});

describe("returnValueForLine", () => {
  it("values a unit at its share of the discounted, taxed invoice", () => {
    // Lines 1,000 and 200, order discount 100 → net 1,100, tax 154, total 1,254.
    // Line a carries 1,000/1,200 of the discount and tax.
    const single = order({ items: [{ id: "a", quantity: 2, unitPrice: 500, discount: 0 }] });
    const value = returnValueForLine(single, "a", 1);
    expect(value).not.toBeNull();
    expect(value!.net).toBe(450);
    expect(value!.tax).toBe(63);
    expect(value!.total).toBe(513);
  });

  it("does not change what the untouched lines are worth", () => {
    const value = returnValueForLine(order(), "a", 1);
    expect(value!.total).toBe(522.5); // net (1000-83.33)/2 + tax 128.33/2
  });

  it("returns the whole invoice value when every unit comes back", () => {
    const single = order({ items: [{ id: "a", quantity: 2, unitPrice: 500, discount: 0 }] });
    const value = returnValueForLine(single, "a", 2);
    expect(value!.total).toBe(1026);
  });

  it("falls back to the raw price when the invoice has no net value", () => {
    const zero = order({ discount: 0, taxRate: 0, items: [{ id: "a", quantity: 1, unitPrice: 0, discount: 0 }] });
    expect(returnValueForLine(zero, "a", 1)!.total).toBe(0);
  });
});
