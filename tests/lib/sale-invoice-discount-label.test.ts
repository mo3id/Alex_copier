import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * خصم الفاتورة وخصم البند مش نفس الحاجة.
 *
 * Both carried the word «الخصم», so an accountant typed into the wrong one and
 * only learned when the save refused it. The invoice-level discount now says it
 * belongs to the whole invoice and carries its own line under it.
 */
const page = fs.readFileSync(path.join(process.cwd(), "src/app/(dashboard)/sales/page.tsx"), "utf8");
const ar = JSON.parse(fs.readFileSync(path.join(process.cwd(), "src/i18n/ar.json"), "utf8")) as Record<string, Record<string, string>>;

describe("the sale form's two discounts", () => {
  it("the invoice discount is labelled as the whole invoice's", () => {
    expect(ar.sales.invoiceDiscount).toBe("خصم على الفاتورة كلها");
    expect(page).toContain('t("sales.invoiceDiscount")');
  });

  it("it explains that it is not the line discount", () => {
    expect(ar.sales.invoiceDiscountHint).toContain("مش من بند واحد");
    expect(page).toContain('t("sales.invoiceDiscountHint")');
  });

  it("the line column keeps the plain word", () => {
    expect(ar.sales.discount).toBe("الخصم");
  });
});
