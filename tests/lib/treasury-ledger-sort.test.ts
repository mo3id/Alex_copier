import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * حركات الخزنة بتتفرز من السيرفر.
 *
 * The ledger is one page at a time; ordering the page in hand would order the
 * fifty rows on screen and leave the rest of the ledger in another order. The
 * order travels with the request, next to the filters.
 */
const route = fs.readFileSync(path.join(process.cwd(), "src/app/api/treasury/transactions/route.ts"), "utf8");
const page = fs.readFileSync(path.join(process.cwd(), "src/app/(dashboard)/treasury/page.tsx"), "utf8");

describe("the treasury ledger", () => {
  it("accepts only the columns it offers", () => {
    expect(route).toContain('const TREASURY_SORT_FIELDS = ["transactionDate", "amount", "voucherNumber", "createdAt", "status"]');
    expect(route).toContain("resolveSort(searchParams, TREASURY_SORT_FIELDS");
  });

  it("orders before it pages", () => {
    expect(route).toMatch(/orderBy: \[orderBy, \{ id: "desc" \}\],\s*skip: \(page - 1\) \* limit/);
  });

  it("opens newest first", () => {
    expect(page).toContain('{ field: "transactionDate", dir: "desc" }');
  });

  it("sends the order with the filters and starts at page one", () => {
    expect(page).toContain('txParams.set("sort", sort.field)');
    expect(page).toContain('txParams.set("dir", sort.dir)');
    expect(page).toContain("setPage(1)");
  });

  it("says how many movements the filter found", () => {
    expect(page).toContain('t("ui.p1Results", { p1: totalRows })');
  });
});
