import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * قائمة الموردين بتتفرز على المجموعة كلها.
 *
 * The endpoint builds the whole filtered list and then takes a page from it, so
 * the order is applied to the whole list before the window — never to the page.
 */
const route = fs.readFileSync(path.join(process.cwd(), "src/app/api/suppliers/route.ts"), "utf8");
const page = fs.readFileSync(path.join(process.cwd(), "src/app/(dashboard)/suppliers/page.tsx"), "utf8");

describe("the supplier list", () => {
  it("accepts only the columns it offers", () => {
    expect(route).toContain('const SUPPLIER_SORT_FIELDS = ["name", "balance", "ordersCount"]');
    expect(route).toContain("resolveSort(params, SUPPLIER_SORT_FIELDS");
  });

  it("sorts the whole list before it takes the page", () => {
    expect(route).toContain("const sorted = [...enriched].sort(");
    expect(route).toContain("items: sorted.slice(skip, skip + pageSize),");
    // The plain list (treasury screens, quick-add dialogs) carries the order too.
    expect(route).toContain("return NextResponse.json(sorted);");
  });

  it("keeps the order the screen always showed when nothing is asked", () => {
    expect(route).toContain('{ field: "balance", dir: "desc" }');
    expect(page).toContain('{ field: "balance", dir: "desc" }');
  });

  it("sends the order with the filters and starts at page one", () => {
    expect(page).toContain('query.set("sort", sort.field)');
    expect(page).toContain('query.set("dir", sort.dir)');
    expect(page).toContain("setPage(1)");
  });

  it("says how many suppliers the filter found", () => {
    expect(page).toContain('t("ui.p1Results", { p1: stats.total })');
  });
});
