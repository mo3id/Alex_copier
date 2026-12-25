import { describe, expect, it } from "vitest";
import { buildPrintTable } from "@/lib/print-document";

/**
 * A list printed with a row count and nothing else, while the cash-position
 * report carried the period, the print date and «صفحة X من Y». Same paper, two
 * different documents. The header block is completed by the builder, so every
 * list and every report says the same three things.
 */
describe("every printed sheet says the same three things", () => {
  const html = buildPrintTable("قائمة الأصناف", ["الصنف", "الكمية"], [["حبر", "6"]], "ar", [
    { label: "عدد الصفوف المطبوعة", value: "1" },
  ]);

  it("names the period even when the page did not", () => {
    expect(html).toContain("الفترة");
    expect(html).toContain("حسب فلتر الشاشة");
  });

  it("carries the print date in the header and in the footer", () => {
    expect(html).toContain("تاريخ الطباعة");
    // The footer prints it beside the page number.
    expect(html).toContain("صفحة 1 من 1");
  });

  it("says it in English too", () => {
    const en = buildPrintTable("Products", ["Item", "Qty"], [["Ink", "6"]], "en", []);
    expect(en).toContain("Period");
    expect(en).toContain("Printed at");
    expect(en).toContain("Page 1 of 1");
  });
});
