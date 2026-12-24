import { describe, expect, it } from "vitest";
import { singularArabicLabel } from "@/lib/quick-add-label";

/**
 * The quick-add buttons the QA round found: «إضافة» glued onto a plural, so the
 * button named a list instead of the one thing it adds.
 */
describe("a quick-add button names one item", () => {
  const reported: Array<[string, string]> = [
    ["الموردون", "مورد"],
    ["المهندسون", "مهندس"],
    ["المستودعات", "مستودع"],
    ["المستثمرون", "مستثمر"],
    ["التسويات", "تسوية"],
    ["اختبارات العملاء", "اختبار عميل"],
    ["الماكينات", "ماكينة"],
    ["العقود", "عقد"],
  ];

  for (const [plural, singular] of reported) {
    it(`turns «${plural}» into «${singular}»`, () => {
      expect(singularArabicLabel(plural)).toBe(singular);
    });
  }

  it("turns «يومية الورشة» into a thing that can be added", () => {
    expect(singularArabicLabel("يومية الورشة")).toBe("حركة يومية");
  });

  it("leaves an ordinary singular alone", () => {
    expect(singularArabicLabel("عميل")).toBe("عميل");
    expect(singularArabicLabel("صنف")).toBe("صنف");
    expect(singularArabicLabel("فاتورة بيع")).toBe("فاتورة بيع");
  });

  it("handles the sound masculine plural without a dictionary", () => {
    expect(singularArabicLabel("المحاسبون")).toBe("محاسب");
    expect(singularArabicLabel("الفنيين")).toBe("فني");
  });
});
