import { describe, expect, it } from "vitest";
import { resolveTaxRate } from "@/lib/vat";

describe("resolveTaxRate", () => {
  it("defaults a tax invoice to 14%", () => {
    expect(resolveTaxRate(true, undefined)).toBe(14);
    expect(resolveTaxRate(true, "0")).toBe(14);
  });
  it("uses the entered rate on a tax invoice", () => {
    expect(resolveTaxRate(true, "5")).toBe(5);
  });
  it("is 0 for a plain invoice", () => {
    expect(resolveTaxRate(false, undefined)).toBe(0);
  });
  it("invoice of 1000 with 10% discount and tax gives 1026", () => {
    const taxable = 1000 - 100;
    expect(Math.round(taxable * (1 + resolveTaxRate(true, "14") / 100) * 100) / 100).toBe(1026);
  });
});
