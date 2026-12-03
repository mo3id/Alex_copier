import { describe, expect, it } from "vitest";
import { arabicFieldError } from "@/lib/arabic-form-validation";

describe("Arabic form validation", () => {
  it("reports missing required values in Arabic", () => {
    expect(arabicFieldError({ required: true, value: "", type: "text" })).toBe("هذا الحقل مطلوب");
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
