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
  it("accepts only the columns it offers", async () => {
    const { SUPPLIER_SORT_FIELDS } = await import("@/lib/supplier-sort");
    expect([...SUPPLIER_SORT_FIELDS]).toEqual(["name", "balance", "ordersCount"]);
    expect(route).toContain("resolveSort(params, SUPPLIER_SORT_FIELDS");
  });

  it("sorts the whole list before it takes the page", () => {
    expect(route).toContain("const sorted = sortSuppliers(enriched, sort);");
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

describe("the supplier order really moves the rows", () => {
  it("sorts by name, balance and order count, both ways", async () => {
    const { sortSuppliers } = await import("@/lib/supplier-sort");
    const rows = [
      { name: "بهاء", balance: 300, ordersCount: 1 },
      { name: "أشرف", balance: 100, ordersCount: 5 },
      { name: "ياسر", balance: 200, ordersCount: 3 },
    ];
    expect(sortSuppliers(rows, { field: "balance", dir: "desc" }).map((r) => r.name)).toEqual(["بهاء", "ياسر", "أشرف"]);
    expect(sortSuppliers(rows, { field: "balance", dir: "asc" }).map((r) => r.name)).toEqual(["أشرف", "ياسر", "بهاء"]);
    expect(sortSuppliers(rows, { field: "ordersCount", dir: "desc" }).map((r) => r.ordersCount)).toEqual([5, 3, 1]);
    expect(sortSuppliers(rows, { field: "ordersCount", dir: "asc" }).map((r) => r.ordersCount)).toEqual([1, 3, 5]);
    // The two directions of the same column never come back identical.
    expect(sortSuppliers(rows, { field: "name", dir: "asc" })).not.toEqual(sortSuppliers(rows, { field: "name", dir: "desc" }));
  });
});
