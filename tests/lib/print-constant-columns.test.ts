import { describe, expect, it } from "vitest";
import { buildPrintTable } from "@/lib/print-document";

/**
 * ت6 of the print round: a collapsed column that is zero on every row is not a
 * fact about the report. Printing «سعر الجملة 0» in the header block reads as
 * broken data on paper, so a constant zero leaves the sheet entirely, while a
 * constant that carries a real value still moves into the header once.
 */
describe("buildPrintTable constant columns", () => {
  const rows = [
    ["001001045", "كيوسيرا 3206", "8,500", "0", "0"],
    ["001002005", "كيوسيرا 4052", "9,500", "0", "0"],
    ["001002007", "كيوسيرا 4053", "10,500", "0", "0"],
  ];
  const headers = ["الكود", "الصنف", "سعر الشراء", "سعر الجملة", "حد الطلب"];

  it("drops a constant zero column instead of printing it as a fact", () => {
    const html = buildPrintTable("الأصناف", headers, rows, "ar");
    expect(html).not.toContain("سعر الجملة");
    expect(html).not.toContain("حد الطلب");
    // The columns that actually vary are still on the sheet.
    expect(html).toContain("سعر الشراء");
    expect(html).toContain("كيوسيرا 4052");
  });

  it("still moves a constant that carries a real value into the header block", () => {
    const withCompany = rows.map((row) => [...row, "شركة جملة آلات"]);
    const html = buildPrintTable("الأصناف", [...headers, "الشركة"], withCompany, "ar");
    expect(html).toContain("الشركة");
    expect(html).toContain("شركة جملة آلات");
  });

  it("keeps the table readable when the zero columns are the only constants", () => {
    const html = buildPrintTable("الأصناف", headers, rows, "ar");
    expect(html).toContain("<table>");
    expect(html).toContain("001001045");
  });
});
