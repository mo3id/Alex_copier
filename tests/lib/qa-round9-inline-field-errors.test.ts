import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

import { clearFieldError, contactFieldErrors, fieldErrorsFrom } from "@/lib/contact-field-errors";
import { PHONE_ERROR_AR } from "@/lib/phone";

/**
 * A refused phone number came back as a toast that vanished, over a dialog that
 * still looked saved: the person had no idea which box to fix. A validation
 * error belongs under its field and stays there until the value is corrected;
 * the toast is for success.
 */
const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");

const DIALOGS: Record<string, string> = {
  "العميل": "src/app/(dashboard)/customers/page.tsx",
  "المورد": "src/app/(dashboard)/suppliers/page.tsx",
  "الموظف": "src/app/(dashboard)/hr/employees/page.tsx",
  "المهندس": "src/app/(dashboard)/engineers/page.tsx",
  "المستخدم": "src/app/(dashboard)/settings/page.tsx",
  "الصنف": "src/components/ProductFormModal.tsx",
  "الفاتورة": "src/app/(dashboard)/sales/page.tsx",
};

describe("خطأ التحقق بيتكتب جنب الحقل", () => {
  for (const [name, file] of Object.entries(DIALOGS)) {
    it(`${name}: بيعرض رسالة تحت الحقل نفسه`, () => {
      const source = read(file);
      // Either the shared component or a plain line under the input: what
      // matters is that the refusal is printed there and stays.
      expect(source, `${file} must print the refusal under the field`).toMatch(/<FormFieldError[^>]*message=\{|role="alert"/);
      expect(source, `${file} must keep the field's own state`).toContain("fieldErrors");
    });
  }

  it("حوارات الهاتف بتتحقق من الرقم قبل ما تبعت", () => {
    for (const file of [
      "src/app/(dashboard)/customers/page.tsx",
      "src/app/(dashboard)/suppliers/page.tsx",
      "src/app/(dashboard)/hr/employees/page.tsx",
      "src/app/(dashboard)/settings/page.tsx",
    ]) {
      expect(read(file), file).toContain("contactFieldErrors(");
      expect(read(file), file).toContain("fieldErrorsFrom(");
    }
  });

  it("رفض الهاتف في حوار الموظف مش توست", () => {
    const employees = read("src/app/(dashboard)/hr/employees/page.tsx");
    // The quantity/phone refusal goes to the field, not to a toast.
    expect(employees).not.toContain('toastError(PHONE_ERROR_AR');
    expect(employees).toContain('setFieldErrors(contactErrors)');
    expect(employees).toContain('setFieldErrors(named)');
  });

  it("الرسالة بتتشال أول ما الحقل يتصلح", () => {
    expect(clearFieldError({ phone: "خطأ", email: "خطأ" }, "phone")).toEqual({ email: "خطأ" });
    expect(clearFieldError({ email: "خطأ" }, "phone")).toEqual({ email: "خطأ" });
  });

  it("بتقرا أخطاء الحقول اللي السيرفر بيسميها", () => {
    expect(fieldErrorsFrom({ fieldErrors: { phone: PHONE_ERROR_AR } })).toEqual({ phone: PHONE_ERROR_AR });
    expect(fieldErrorsFrom({ fieldErrors: { phone: "  " } })).toEqual({});
    expect(fieldErrorsFrom({ error: "لا" })).toEqual({});
    expect(fieldErrorsFrom(null)).toEqual({});
  });

  it("بترفض نفس الأرقام اللي السيرفر بيرفضها", () => {
    for (const phone of ["abc", "12", "0101234567", "05012345678"]) {
      const errors = contactFieldErrors({ phone });
      expect(errors.phone, phone).toBe(PHONE_ERROR_AR);
    }
    for (const phone of ["01012345678", "+201012345678", "00201012345678", "011 1234 5678"]) {
      expect(contactFieldErrors({ phone }).phone, phone).toBeUndefined();
    }
    expect(contactFieldErrors({ phone: "" })).toEqual({});
    expect(contactFieldErrors({ email: "not-an-email" }).email).toBeTruthy();
    expect(contactFieldErrors({ email: "a@b.co" })).toEqual({});
  });
});
