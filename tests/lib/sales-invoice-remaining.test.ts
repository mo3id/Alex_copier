import { describe, expect, it } from "vitest";
import { salesInvoiceRemaining } from "@/lib/sales-invoice-remaining";

describe("salesInvoiceRemaining", () => {
  it("does not show a balance due after the full invoice was returned", () => {
    expect(salesInvoiceRemaining(1000, 100, 1000)).toBe(0);
  });
  it("counts partial approved returns alongside payments", () => {
    expect(salesInvoiceRemaining(1000, 100, 350)).toBe(550);
  });
  it("preserves the balance when no return is approved and rounds to piastres", () => {
    expect(salesInvoiceRemaining(1000, 100)).toBe(900);
    expect(salesInvoiceRemaining(100, 10.12, 2.34)).toBe(87.54);
  });
});
