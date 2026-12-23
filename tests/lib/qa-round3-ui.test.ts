import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

import { displayToIso, maskDate } from "@/components/DateRangeFilter";

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");

describe("١) تبويبات الشركات على الموبايل", () => {
  const tabs = read("src/components/CompanyTabs.tsx");

  it("scrolls inside itself instead of stretching the page", () => {
    // Both tablists, the loading skeleton and the real one, must carry the
    // phone row classes. Checking the file once let the skeleton pass the test
    // while the tablist the accountant actually sees stayed broken.
    const lists = tabs.split('role="tablist"').slice(1);
    expect(lists.length).toBe(2);
    for (const list of lists) {
      const classes = list.slice(0, list.indexOf("${className}"));
      expect(classes).toContain("overflow-x-auto");
      expect(classes).toContain("w-full max-w-full");
      // basis 100% and no shrink: next to the period filter a plain w-full
      // still shrank to 23px, so the row scrolled inside a sliver.
      expect(classes).toContain("flex-[0_0_100%]");
      expect(classes).toContain("flex-nowrap");
      expect(classes).toContain("sm:flex-wrap");
    }
    // The wrapping row that stacked the tabs in a narrow column is gone.
    expect(tabs).not.toContain("no-print flex flex-wrap items-center gap-1.5");
  });

  it("never squeezes a tab below its text on a phone", () => {
    expect(tabs).toContain("flex-none shrink-0 whitespace-nowrap");
    expect(tabs).not.toContain("min-w-24 flex-1 rounded-xl");
  });
});

describe("٢) مصطلح المبيعات واحد", () => {
  it("the button and the dialog say «إضافة فاتورة بيع»", () => {
    const ar = JSON.parse(read("src/i18n/ar.json"));
    expect(ar.sales.addOrder).toBe("إضافة فاتورة بيع");
  });

  it("the banner that explained a difference that no longer exists is gone", () => {
    expect(read("src/app/(dashboard)/sales/page.tsx")).not.toContain("salesOrderAReservationOr");
  });
});

describe("٣) التاريخ dd/mm/yyyy", () => {
  it("shows the date the way the office writes it", () => {
    expect(maskDate("23122026")).toBe("23/12/2026");
    expect(displayToIso("23/12/2026")).toBe("2026-12-23");
    expect(displayToIso("31/02/2026")).toBeNull();
  });

  it("the filter is a text field, not the browser's date widget", () => {
    const filter = read("src/components/DateRangeFilter.tsx");
    expect(filter).not.toContain('type="date"');
    expect(filter).toContain('inputMode="numeric"');
  });
});

describe("٤) تصدير تقرير كروته بس", () => {
  const view = read("src/components/reports/ReportView.tsx");

  it("exports the summary cards when there are no detail rows", () => {
    expect(view).toContain("rows.length === 0 && summaryCards.length > 0");
    expect(view).toContain('t("reports.exportItem")');
  });

  it("does not disable the export while cards exist", () => {
    expect(view).toContain("const nothingToExport = filtered.length === 0 && summaryCards.length === 0;");
    expect(view).not.toContain("getExport={getExport} disabled={filtered.length === 0}");
  });
});

describe("٥) المسميات الوظيفية: كل رقم بيقول معناه", () => {
  it("the departments card counts registered titles", () => {
    expect(read("src/app/(dashboard)/hr/departments/page.tsx")).toContain('t("hr.departments.statJobTitlesRegistered")');
  });

  it("the employees card counts titles in use", () => {
    expect(read("src/app/(dashboard)/hr/employees/page.tsx")).toContain('t("hr.employees.statJobTitlesUsed")');
  });
});

describe("٢ب) الدليل كمان بيقول «فاتورة بيع»", () => {
  it("no «طلب مبيعات» left anywhere in the app text", () => {
    const files = ["src/lib/guides-content.ts", "src/i18n/ar.json", "src/i18n/en.json"];
    for (const file of files) expect(read(file), file).not.toContain("طلب مبيعات");
  });
});
