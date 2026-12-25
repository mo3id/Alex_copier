import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * قائمة المشتريات بتتفرز من السيرفر.
 *
 * The feed orders the whole filtered set before it takes a page, and the order
 * travels in the same request as the filters.
 */
const feed = fs.readFileSync(path.join(process.cwd(), "src/lib/purchases-feed.ts"), "utf8");
const route = fs.readFileSync(path.join(process.cwd(), "src/app/api/purchases/route.ts"), "utf8");
const page = fs.readFileSync(path.join(process.cwd(), "src/app/(dashboard)/purchases/page.tsx"), "utf8");

describe("the purchases list", () => {
  it("accepts only the columns it offers", () => {
    expect(feed).toContain('const PURCHASE_SORT_FIELDS = ["createdAt", "orderDate", "orderNumber", "total"]');
    expect(feed).toContain("PURCHASE_SORT_FIELDS,");
  });

  it("orders before it pages", () => {
    expect(feed).toContain('orderBy: [orderBy, { id: "desc" }],');
  });

  it("the route passes the order from the request into the feed", () => {
    expect(route).toContain('sort: params.get("sort"),');
    expect(route).toContain('dir: params.get("dir"),');
  });

  it("opens newest first and sends the order with the filters", () => {
    expect(page).toContain('{ field: "createdAt", dir: "desc" }');
    expect(page).toContain('query.set("sort", sort.field)');
    expect(page).toContain('query.set("dir", sort.dir)');
  });

  it("says how many orders the filter found", () => {
    expect(page).toContain('t("ui.p1Results", { p1: total })');
  });
});
