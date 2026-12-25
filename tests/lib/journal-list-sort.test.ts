import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * اليومية بتتفرز من السيرفر.
 *
 * The entries read as cards, not as a table with header cells, so the order is
 * chosen above the list. The rule is the same one the other lists follow: the
 * server orders the whole journal before it pages, and the request is sent again
 * when the order changes.
 */
const route = fs.readFileSync(path.join(process.cwd(), "src/app/api/accounting/journal/route.ts"), "utf8");
const page = fs.readFileSync(path.join(process.cwd(), "src/app/(dashboard)/accounting/journal/page.tsx"), "utf8");

describe("the journal list", () => {
  it("accepts only the columns it offers", () => {
    expect(route).toContain('const JOURNAL_SORT_FIELDS = ["date", "entryNumber", "description"]');
    expect(route).toContain("resolveSort(searchParams, JOURNAL_SORT_FIELDS");
  });

  it("orders before it pages", () => {
    expect(route).toMatch(/orderBy: \[orderBy, \{ id: "desc" \}\],\s*skip: \(page - 1\) \* pageSize/);
  });

  it("opens newest first", () => {
    expect(page).toContain('{ field: "date", dir: "desc" }');
  });

  it("sends the order in the query and refetches when it changes", () => {
    expect(page).toContain('params.set("sort", sort.field)');
    expect(page).toContain('params.set("dir", sort.dir)');
    expect(page).toContain("groupBy, sort.field, sort.dir]");
    // The loader keys off the query, so a new order reaches the server.
    expect(page).toContain("}, [companyId, tab, page, query, t, ledgerAccountId]);");
  });

  it("the control says which way it is sorted, not just which column", () => {
    expect(page).toContain('aria-pressed={active}');
    expect(page).toContain('sort.dir === "asc" ? "▲" : "▼"');
  });
});
