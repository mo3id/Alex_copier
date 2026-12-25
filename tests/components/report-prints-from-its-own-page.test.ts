import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * التقرير ليه صفحة طباعة خاصة بيه.
 *
 * The journal printed by building the sheet in the browser and handing it to a
 * hidden frame. When the popup was blocked the browser printed the app screen:
 * the sidebar, the filters and the buttons, with no report on the page. A report
 * now prints from its own address, the way an invoice does.
 */

const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), "utf8");

describe("the journal prints from its own page", () => {
  it("the screen opens the report print route instead of printing itself", () => {
    const page = read("src/app/(dashboard)/accounting/journal/page.tsx");
    expect(page).toContain("/print/report/");
    expect(page).toContain('window.open(`/print/report/${kind}?');
    // The old path printed the screen when the popup was blocked.
    expect(page).not.toContain('printHtmlDocument(buildPrintTable(t("ui.journal")');
  });

  it("the print page carries the header, the footer and the filter scope", () => {
    const route = read("src/app/print/report/[kind]/page.tsx");
    // buildPrintTable writes the title, the meta block and the «صفحة x من y» footer.
    expect(route).toContain("buildPrintTable(");
    expect(route).toContain("keepAllColumns: true");
    // The scope travels in the URL, so the sheet matches what the screen shows.
    for (const param of ["companyId", "period", "from", "to", "hideReversals", "accountId", "movementOnly"]) {
      expect(route, param).toContain(`"${param}"`);
    }
  });

  it("the printed journal walks every filtered page, not the open one", () => {
    const route = read("src/app/print/report/[kind]/page.tsx");
    expect(route).toContain("pageSize");
    expect(route).toContain("while (pageNumber <= pages");
  });
});

describe("a report link works on its own", () => {
  it("defaults to the first company and the current month", () => {
    const route = read("src/app/print/report/[kind]/page.tsx");
    expect(route).toContain('period || "thisMonth"');
    expect(route).toContain("if (!companyId)");
  });

  it("says there is nothing to print instead of printing an empty sheet", () => {
    const route = read("src/app/print/report/[kind]/page.tsx");
    expect(route).toContain("body.length === 0");
    expect(route).toContain("labels.empty");
    const page = read("src/app/(dashboard)/accounting/journal/page.tsx");
    expect(page).toContain('t("common.nothingToPrint")');
  });
});
