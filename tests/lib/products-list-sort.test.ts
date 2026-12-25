import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * كتالوج المنتجات بيتفرز من السيرفر.
 *
 * The catalogue is read in one request and filtered in the browser, so the
 * order has to come from the server: ordering what the browser holds would only
 * order the rows that happen to be loaded.
 */
const route = fs.readFileSync(path.join(process.cwd(), "src/app/api/products/route.ts"), "utf8");
const page = fs.readFileSync(path.join(process.cwd(), "src/app/(dashboard)/products/page.tsx"), "utf8");

describe("the product list", () => {
  it("accepts only the columns it offers", () => {
    expect(route).toContain('const PRODUCT_SORT_FIELDS = ["name", "sku", "purchasePrice", "createdAt"]');
    expect(route).toContain("resolveSort(urlParams, PRODUCT_SORT_FIELDS");
  });

  it("stays alphabetical when nothing is asked", () => {
    expect(route).toContain('{ field: "name", dir: "asc" }');
    expect(page).toContain('{ field: "name", dir: "asc" }');
  });

  it("the page asks the server for the order and refetches when it changes", () => {
    expect(page).toContain("sort=${encodeURIComponent(sort.field)}&dir=${sort.dir}");
    expect(page).toContain("}, [sort.field, sort.dir]);");
  });

  it("says how many products the filter found", () => {
    expect(page).toContain('t("ui.p1Results", { p1: filtered.length })');
  });
});
