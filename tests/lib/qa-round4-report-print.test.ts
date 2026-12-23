import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

import { buildPrintTable, ROWS_PER_PRINT_PAGE, ROWS_PER_PRINT_PAGE_LANDSCAPE } from "@/lib/print-document";

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");

const rows = (n: number) => Array.from({ length: n }, (_, i) => [`صنف ${i + 1}`, "1,000 ج.م"]);

describe("ورقة التقرير المطبوعة", () => {
  it("carries a footer on every page: report name, print time, page x of y", () => {
    const total = ROWS_PER_PRINT_PAGE * 3 + 7;
    const html = buildPrintTable("قطع الغيار", ["الصنف", "القيمة"], rows(total), "ar", [
      { label: "الشركة", value: "شركة جملة آلات" },
    ]);
    const pages = Math.ceil(total / ROWS_PER_PRINT_PAGE);
    expect(html.match(/class="foot"/g)?.length).toBe(pages);
    expect(html).toContain(`صفحة 1 من ${pages}`);
    expect(html).toContain(`صفحة ${pages} من ${pages}`);
    expect(html).toContain("قطع الغيار");
    expect(html).toContain('class="sheet"');
  });

  it("prints the company and the period it was printed for", () => {
    const html = buildPrintTable("الموقف النقدي", ["البند", "القيمة"], rows(3), "ar", [
      { label: "الشركة", value: "شركة جملة آلات" },
      { label: "الفترة", value: "01/12/2026 — 23/12/2026" },
    ]);
    expect(html).toContain("شركة جملة آلات");
    expect(html).toContain("01/12/2026");
    expect(html).toContain('class="meta"');
  });

  it("wraps a long name on paper instead of cutting it", () => {
    const css = read("src/lib/print-document.ts");
    expect(css).not.toContain("td.cut { white-space: nowrap");
    expect(css).toContain("td.cut { white-space: normal");
  });
});

describe("عدد الصفوف في الصفحة", () => {
  it("is the count a real A4 print holds, measured not estimated", () => {
    // Measured by printing the document to PDF with headless Chrome: a four
    // column portrait sheet held 18 rows of long wrapped names, a nine column
    // landscape sheet held 9. Both printed one physical page per footer number.
    expect(ROWS_PER_PRINT_PAGE).toBe(18);
    expect(ROWS_PER_PRINT_PAGE_LANDSCAPE).toBe(9);
    const landscape = buildPrintTable("تقرير", ["أ", "ب", "ج", "د", "ه"], [["1", "2", "3", "4", "5"]], "ar");
    expect(landscape).toContain("size: A4 landscape");
  });
});

describe("ميتا الورقة مش بتضيع في الطريق", () => {
  it("TablePrintButton keeps the page's own header block", () => {
    const button = read("src/components/TablePrintButton.tsx");
    expect(button).toContain("...(all.meta ?? [])");
  });

  it("every report that prints a sheet hands over a company, a period and a date", () => {
    for (const page of [
      "src/app/(dashboard)/reports/cash/page.tsx",
      "src/app/(dashboard)/reports/satisfaction/page.tsx",
      "src/app/(dashboard)/reports/investors/page.tsx",
    ]) {
      const source = read(page);
      expect(source, page).toContain('t("common.company")');
      expect(source, page).toContain('t("reports.period")');
      expect(source, page).toContain('t("reports.printDate")');
    }
  });

  it("prints the footer date in latin digits like the page number", () => {
    const doc = read("src/lib/print-document.ts");
    expect(doc).toContain('"ar-EG-u-nu-latn"');
  });
});

describe("التقارير بتمرّر العنوان والبيانات الصح", () => {
  it("the cash report prints its own name, not «التقارير»", () => {
    const cash = read("src/app/(dashboard)/reports/cash/page.tsx");
    expect(cash).toContain('title={t("reports.liveCashPosition")}');
    expect(cash).not.toContain('title={t("reports.title")}');
    expect(cash).toContain("getRows={getExport}");
  });

  it("the satisfaction report prints its own name", () => {
    const page = read("src/app/(dashboard)/reports/satisfaction/page.tsx");
    expect(page).toContain('title={t("reports.customerSatisfaction")}');
    expect(page).not.toContain('title={t("reports.title")}');
  });

  it("every ReportView sheet carries the company and the period", () => {
    const view = read("src/components/reports/ReportView.tsx");
    expect(view).toContain("const printMeta = () =>");
    expect(view).toContain("meta: printMeta()");
    expect(view).toContain("getRows={getPrintRows}");
    expect(view).toContain("getExportRows={getExport}");
    // The label has to exist in the messages: a missing key printed the raw key.
    expect(view).toContain('t("reports.allCompanies")');
  });

  it("the paper keeps the screen's money formatting, the workbook keeps numbers", () => {
    const view = read("src/components/reports/ReportView.tsx");
    expect(view).toContain("numberFormatter(value, locale)");
    expect(view).toContain("money.test(renderedText)");
  });
});

describe("الورقة بتعرض كل عمود على الشاشة", () => {
  it("keeps a column that is zero or the same on every row", () => {
    const headers = ["المهندس", "الحساب", "المناطق", "المهارات", "طلبات مفتوحة", "طلبات محلولة", "زيارات", "متوسط التقييم", "الراتب الأساسي"];
    const rows = [
      ["أحمد", "مستحق", "الإسكندرية", "طباعة", "0", "0", "0", "0", "4,000"],
      ["محمد", "مستحق", "القاهرة", "طباعة", "0", "0", "0", "0", "4,000"],
    ];
    const sheet = buildPrintTable("أداء المهندسين", headers, rows, "ar", [], { keepAllColumns: true });
    for (const header of headers) expect(sheet).toContain(`>${header}</th>`);
    expect(sheet.match(/<th scope="col">/g)?.length).toBe(9);
  });

  it("the report print button asks for all of them", () => {
    expect(read("src/components/reports/ReportPrintButton.tsx")).toContain("{ keepAllColumns: true }");
  });

  it("a list sheet may still lift a constant column, a report may not", () => {
    const headers = ["الصنف", "الشركة", "النوع", "الكمية", "السعر"];
    const rows = [
      ["أ", "شركة واحدة", "قطعة", "1", "10"],
      ["ب", "شركة واحدة", "قطعة", "2", "20"],
    ];
    const sheet = buildPrintTable("قائمة", headers, rows, "ar");
    expect(sheet).not.toContain(">الشركة</th>");
  });
});
