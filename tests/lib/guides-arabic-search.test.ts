import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { guides } from "@/lib/guides-content";
import { matchesArabicSearch, normalizeArabic, searchKey } from "@/lib/arabic-search";

/**
 * الشرح موجود، والمشكلة إن البحث ما لاقاهوش.
 *
 * The product-archive refusal sends the accountant to a stock adjustment, and
 * the explanation for it is on the guides page. Searching «تسوية مخزون» there
 * returned nothing, because the guide says «تسوية المخزون» and the search
 * compared letters. A reader who is told to look something up and cannot find
 * it concludes the explanation is missing.
 */
describe("Arabic search in the guides", () => {
  it("the definite article does not change the word", () => {
    expect(matchesArabicSearch("تسوية المخزون — تصحيح الكمية", "تسوية مخزون")).toBe(true);
    expect(matchesArabicSearch("تسوية مخزون", "تسوية المخزون")).toBe(true);
    expect(searchKey("تسوية المخزون")).toBe("تسويه مخزون");
  });

  it("hamza and alef forms are the same letter", () => {
    expect(matchesArabicSearch("إذن استلام نقدية", "اذن استلام")).toBe(true);
    expect(matchesArabicSearch("أرصدة افتتاحية", "ارصده")).toBe(true);
    expect(normalizeArabic("مُخْزَن")).toBe("مخزن");
  });

  it("a query that is not there still says so", () => {
    expect(matchesArabicSearch("تسوية المخزون", "كشف حساب مورد")).toBe(false);
  });

  it("the stock adjustment explanation is found by the phrase the refusal uses", () => {
    for (const locale of ["ar", "en"] as const) {
      const content = guides[locale];
      const found = content.sections.filter((section) =>
        matchesArabicSearch(
          [section.title, section.summary, ...section.steps, ...section.effects].join(" "),
          locale === "ar" ? "تسوية مخزون" : "stock adjustment",
        ),
      );
      expect(found.map((section) => section.id), locale).toContain("stock-adjustments");
    }
  });

  it("the refusal that sends the accountant to it names the explanation", () => {
    const route = fs.readFileSync(path.join(process.cwd(), "src/app/api/products/[id]/route.ts"), "utf8");
    const start = route.indexOf("function stockBlocksArchiveMessage");
    const message = route.slice(start, start + 900);
    expect(message).toContain("تسوية مخزون");
    expect(message).toContain("الشروحات");
    expect(message).toContain("تسوية المخزون");
  });

  it("the guides page matches through the Arabic helper, not letter for letter", () => {
    const page = fs.readFileSync(path.join(process.cwd(), "src/app/(dashboard)/guides/page.tsx"), "utf8");
    expect(page).toContain("matchesArabicSearch(");
    expect(page).not.toContain("value.toLocaleLowerCase().includes(needle)");
  });
});
