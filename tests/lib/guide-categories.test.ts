import { describe, expect, it } from "vitest";
import { guides } from "@/lib/guides-content";
import { guideCategory, guideShelfOrder } from "@/lib/guide-categories";

/**
 * The index had thirty overlapping categories: «المالية» و«المالية والخزينة»
 * و«الخزينة» و«المحاسبة» were four shelves for the same work, and a reader had
 * to guess where a guide sat. Every guide now lands on one of a few shelves.
 */
describe("the guides index has shelves a person can scan", () => {
  it("folds the treasury and finance categories into one shelf", () => {
    expect(guideCategory("المالية")).toBe("المالية والخزينة");
    expect(guideCategory("الخزينة")).toBe("المالية والخزينة");
    expect(guideCategory("المالية والخزينة")).toBe("المالية والخزينة");
    expect(guideCategory("Finance & treasury")).toBe("المالية والخزينة");
  });

  it("folds the sales and customers categories into one shelf", () => {
    expect(guideCategory("المبيعات")).toBe("المبيعات والعملاء");
    expect(guideCategory("العملاء")).toBe("المبيعات والعملاء");
    expect(guideCategory("Sales & customers")).toBe("المبيعات والعملاء");
  });

  it("keeps accounting and reports together", () => {
    expect(guideCategory("المحاسبة")).toBe("المحاسبة والتقارير");
    expect(guideCategory("التقارير")).toBe("المحاسبة والتقارير");
    expect(guideCategory("Reports")).toBe("المحاسبة والتقارير");
  });

  it("puts the admin and permission guides on one shelf", () => {
    expect(guideCategory("الإدارة")).toBe("الصلاحيات والمستخدمون");
    expect(guideCategory("الصلاحيات والمستخدمون")).toBe("الصلاحيات والمستخدمون");
    expect(guideCategory("Administration")).toBe("الصلاحيات والمستخدمون");
  });

  it("leaves a category it has never seen as it is", () => {
    expect(guideCategory("تصنيف جديد")).toBe("تصنيف جديد");
  });

  it("gives the whole index a handful of shelves, not thirty", () => {
    for (const locale of ["ar", "en"] as const) {
      const shelves = guideShelfOrder(guides[locale].sections.map((section) => section.category));
      expect(shelves.length).toBeLessThanOrEqual(12);
      expect(shelves.length).toBeGreaterThan(3);
      // No shelf is listed twice, and no guide is left without one.
      expect(new Set(shelves).size).toBe(shelves.length);
      for (const section of guides[locale].sections) {
        expect(shelves).toContain(guideCategory(section.category));
      }
    }
  });
});
