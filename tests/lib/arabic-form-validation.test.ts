import { describe, expect, it } from "vitest";
import { arabicFieldError } from "@/lib/arabic-form-validation";

describe("Arabic form validation", () => {
  it("names the field that is missing, not just «حقل مطلوب»", () => {
    // The production walk met «هذا الحقل مطلوب» on an invoice dialog with no
    // lines and had to hunt for the empty box. The message says which one.
    expect(arabicFieldError({ required: true, value: "", type: "text", label: "اسم العميل" })).toBe(
      "اكتب «اسم العميل»",
    );
    expect(arabicFieldError({ required: true, value: "", type: "select-one", label: "المخزن" })).toBe(
      "اختار «المخزن»",
    );
    expect(arabicFieldError({ required: true, value: "", type: "checkbox", label: "الشروط" })).toBe(
      "لازم تعلّم «الشروط»",
    );
    // A field the screen never labelled still gets an instruction, not a label
    // it does not have.
    expect(arabicFieldError({ required: true, value: "", type: "text" })).toBe(
      "هذا الحقل مطلوب — املأه قبل الحفظ",
    );
  });

  it("validates email and numeric range without browser messages", () => {
    expect(arabicFieldError({ type: "email", value: "not-an-email" })).toBe("أدخل بريدًا إلكترونيًا صحيحًا");
    expect(arabicFieldError({ type: "number", value: "0", min: "0.01" })).toBe("القيمة يجب ألا تقل عن 0.01");
  });

  it("accepts valid optional values", () => {
    expect(arabicFieldError({ type: "email", value: "" })).toBeNull();
    expect(arabicFieldError({ required: true, type: "text", value: "valid" })).toBeNull();
  });
});
