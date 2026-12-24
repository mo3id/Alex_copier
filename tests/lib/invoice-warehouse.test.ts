import { describe, expect, it } from "vitest";
import { invoiceHeaderWarehouseName } from "@/lib/invoice-warehouse";

/**
 * The printed invoice names the store the goods actually left.
 *
 * The header said «المخزن: شركة جملة قطع غيار» (the company's main store) while
 * the item line said «مخزن مصطفى رضوان». An accountant reads the header as
 * where the stock went, so it has to be the store the line moved — and when one
 * invoice draws from two stores, the header names none and the line column
 * carries each line's own.
 */
describe("the printed invoice header warehouse", () => {
  it("names the store the lines moved", () => {
    expect(invoiceHeaderWarehouseName(["مخزن مصطفى رضوان", "مخزن مصطفى رضوان"], "شركة جملة قطع غيار"))
      .toBe("مخزن مصطفى رضوان");
  });

  it("names nothing when one sale drew from two stores", () => {
    expect(invoiceHeaderWarehouseName(["مخزن مصطفى رضوان", "المخزن الرئيسي"], "شركة جملة قطع غيار"))
      .toBeUndefined();
  });

  it("falls back to the main store only for lines that name none", () => {
    expect(invoiceHeaderWarehouseName([null, "", undefined], "شركة جملة قطع غيار"))
      .toBe("شركة جملة قطع غيار");
    expect(invoiceHeaderWarehouseName([], null)).toBeUndefined();
  });

  it("ignores blanks next to a named store", () => {
    expect(invoiceHeaderWarehouseName(["مخزن مصطفى رضوان", null, "  "], "شركة جملة قطع غيار"))
      .toBe("مخزن مصطفى رضوان");
  });
});
