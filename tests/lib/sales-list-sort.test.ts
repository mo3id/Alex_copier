import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * قائمة المبيعات بتتفرز من السيرفر.
 *
 * The list request carries the filters and the page; the order travels with
 * them so the whole filtered set is ordered before a page is taken from it.
 */
const route = fs.readFileSync(path.join(process.cwd(), "src/app/api/sales/route.ts"), "utf8");
const page = fs.readFileSync(path.join(process.cwd(), "src/app/(dashboard)/sales/page.tsx"), "utf8");

describe("the sales list", () => {
  it("accepts only the columns it offers", () => {
    expect(route).toContain('const SALE_SORT_FIELDS = ["orderDate", "invoiceNumber", "total", "createdAt"]');
    expect(route).toContain("resolveSort(searchParams, SALE_SORT_FIELDS");
  });

  it("orders before it pages", () => {
    expect(route).toMatch(/orderBy: \[orderBy, \{ id: "desc" \}\],\s*\.\.\.\(paged \? \{ skip: \(page - 1\) \* pageSize/);
  });

  it("opens newest first and sends the order with the filters", () => {
    expect(page).toContain('{ field: "orderDate", dir: "desc" }');
    expect(page).toContain('query.set("sort", sort.field)');
    expect(page).toContain('query.set("dir", sort.dir)');
  });

  it("says how many orders the filter found", () => {
    expect(page).toContain('t("ui.p1Results", { p1: total })');
  });
});
