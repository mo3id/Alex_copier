import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * قائمة العملاء بتتفرز من السيرفر.
 *
 * The list is filtered, counted and paged on the server, so the order has to
 * travel with the request: ordering the page in hand would order 25 rows and
 * leave the rest of the file in another order.
 */
const route = fs.readFileSync(path.join(process.cwd(), "src/app/api/customers/route.ts"), "utf8");
const page = fs.readFileSync(path.join(process.cwd(), "src/app/(dashboard)/customers/page.tsx"), "utf8");

describe("the customer list", () => {
  it("accepts only the columns it offers", () => {
    expect(route).toContain('const CUSTOMER_SORT_FIELDS = ["createdAt", "name", "lastPaymentDate", "totalDebt", "remainingDebt"]');
    expect(route).toContain("resolveSort(params, CUSTOMER_SORT_FIELDS");
  });

  it("orders before it pages, on the list and on the export alike", () => {
    const ordered = route.split('orderBy: [orderBy, { id: "desc" }]').length - 1;
    expect(ordered).toBe(2);
  });

  it("sends the order with the filters, so the export carries it too", () => {
    expect(page).toContain('params.set("sort", sort.field)');
    expect(page).toContain('params.set("dir", sort.dir)');
    expect(page).toContain("setPage(1)");
  });

  it("opens newest first and says how many customers the filter found", () => {
    expect(page).toContain('{ field: "createdAt", dir: "desc" }');
    expect(page).toContain('t("ui.p1Results", { p1: total })');
  });
});
