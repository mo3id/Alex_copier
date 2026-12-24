import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import path from "path";
import { arabicFieldError } from "@/lib/arabic-form-validation";

/**
 * A validation message has to say what is wrong and where.
 *
 * The production walk met «هذا الحقل مطلوب» on an invoice dialog with no lines
 * and had to hunt the form for the empty box, and an invoice with no lines was
 * told to add a line «في الأصناف المستبدلة» — a different part of the screen.
 * A zero price on an edit saved with no question while creating the same
 * invoice asked first.
 */

const root = path.resolve(__dirname, "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

describe("the field message names the field", () => {
  it("uses the screen's own words for the missing box", () => {
    expect(arabicFieldError({ required: true, value: "", type: "text", label: "اسم العميل" })).toContain("اسم العميل");
    expect(arabicFieldError({ required: true, value: "", type: "select-one", label: "المخزن" })).toBe(
      "اختار «المخزن»",
    );
  });

  it("never leaves the person with a bare «قيمة غير صحيحة»", () => {
    const message = arabicFieldError({
      type: "number",
      value: "abc",
      label: "السعر",
      validity: { badInput: true },
    });
    expect(message).toContain("السعر");
  });

  it("the screen reads a label off the field", () => {
    const source = read("src/components/ArabicFormValidation.tsx");
    expect(source).toContain("fieldLabel(control)");
    expect(source).toContain("label: fieldLabel(control)");
  });
});

describe("the invoice says it has no lines", () => {
  const source = read("src/app/(dashboard)/sales/page.tsx");

  it("points at the invoice, not at the trade-in list", () => {
    expect(source).toContain('t("ui.addAtLeastOneInvoiceItem")');
    const dictionary = JSON.parse(read("src/i18n/ar.json"));
    expect(dictionary.ui.addAtLeastOneInvoiceItem).toContain("الفاتورة");
    expect(dictionary.ui.addAtLeastOneInvoiceItem).not.toContain("المستبدلة");
  });
});

describe("a zero price is asked about on edit too", () => {
  it("the edit route refuses a zero line until it is confirmed", () => {
    const source = read("src/app/api/sales/[id]/route.ts");
    expect(source).toContain("ZERO_PRICE_CONFIRMATION_REQUIRED");
    expect(source).toContain("raw.confirmZeroPrice !== true");
  });

  it("creating and editing answer with the same code the screen handles", () => {
    const create = read("src/app/api/sales/route.ts");
    expect(create).toContain("ZERO_PRICE_CONFIRMATION_REQUIRED");
    const screen = read("src/app/(dashboard)/sales/page.tsx");
    expect(screen).toContain('data?.code === "ZERO_PRICE_CONFIRMATION_REQUIRED"');
    expect(screen).toContain("confirmZeroPrice: true");
  });
});
