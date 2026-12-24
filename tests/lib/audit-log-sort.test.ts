import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * سجل التدقيق بيتفرز من السيرفر.
 *
 * 6,101 rows over 611 pages: sorting the page on screen would order 25 rows and
 * leave the other 608 pages in another order. The order therefore travels with
 * the request, next to the filters, and the server orders before it pages.
 */
const route = fs.readFileSync(path.join(process.cwd(), "src/app/api/audit-log/route.ts"), "utf8");
const page = fs.readFileSync(path.join(process.cwd(), "src/app/(dashboard)/audit-log/page.tsx"), "utf8");

describe("the audit log sorts the whole log", () => {
  it("accepts only the columns it offers", () => {
    expect(route).toContain('const AUDIT_SORT_FIELDS = ["createdAt", "actorName", "action", "entity", "screen"]');
    expect(route).toContain("resolveSort(searchParams, AUDIT_SORT_FIELDS");
  });

  it("orders before it pages", () => {
    expect(route).toMatch(/orderBy,\s*skip: \(page - 1\) \* pageSize/);
  });

  it("defaults to newest first", () => {
    expect(route).toContain('{ field: "createdAt", dir: "desc" }');
    expect(page).toContain('{ field: "createdAt", dir: "desc" }');
  });

  it("sends the order with the filters and starts again at page one", () => {
    expect(page).toContain('params.set("sort", sort.field)');
    expect(page).toContain('params.set("dir", sort.dir)');
    expect(page).toContain("setPage(1)");
  });

  it("says how many rows the filter found", () => {
    expect(page).toContain('t("ui.p1Results", { p1: data.total })');
  });
});
