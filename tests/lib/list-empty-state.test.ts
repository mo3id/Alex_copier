import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * A list that matches nothing says so.
 *
 * Searching a name that does not exist used to leave an empty table body — or a
 * single blank row — with no word to the reader, on the employees list and on
 * most of the other lists. Every table body that renders the page's own list
 * now carries the standard empty state, the same «لا توجد بيانات» the rest of
 * the app shows, keyed on the list the search box filters.
 *
 * This walks the dashboard pages and fails on a list table whose empty case is
 * never handled, so a new list cannot quietly ship without it.
 */

/** The list variables a page's own tables render — what its search box filters. */
const LIST_VARS = [
  "paged",
  "pagedReturns",
  "pagedMachines",
  "pagedMovements",
  "rows",
  "filtered",
  "displayDepartments",
  "days",
];

/**
 * Pages whose table is an entry grid, not a list: the manual journal entry
 * screen always renders its own blank rows to type into, so it has no empty
 * case to show.
 */
const ENTRY_GRIDS = new Set(["src/app/(dashboard)/accounting/manual-entry/page.tsx"]);

function pages(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) pages(path, found);
    else if (entry === "page.tsx") found.push(path);
  }
  return found;
}

/** Lists a page renders in a table body, with the body's source. */
function listTables(source: string): { variable: string; body: string }[] {
  const tables: { variable: string; body: string }[] = [];
  let from = 0;
  for (;;) {
    const open = source.indexOf("<tbody", from);
    if (open < 0) break;
    const close = source.indexOf("</tbody>", open);
    if (close < 0) break;
    const body = source.slice(open, close);
    from = close + 7;
    for (const match of body.matchAll(/\{\s*(\w+)\.map\(/g)) {
      if (!LIST_VARS.includes(match[1])) continue;
      if (tables.some((table) => table.variable === match[1] && table.body === body)) continue;
      tables.push({ variable: match[1], body });
    }
  }
  return tables;
}

describe("every list says when it is empty", () => {
  it("no list table renders rows without an empty case", () => {
    const offenders: string[] = [];
    for (const path of pages("src/app/(dashboard)")) {
      if (ENTRY_GRIDS.has(path)) continue;
      const source = readFileSync(path, "utf8");
      for (const { variable, body } of listTables(source)) {
        if (body.includes("common.noData")) continue;
        if (new RegExp(`${variable}\\.length\\s*===\\s*0`).test(body)) continue;
        offenders.push(`${path}: ${variable}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("the empty state is the standard one, not a sentence of its own", () => {
    // The employees list used to answer a search that matched nothing with its
    // own wording; the reader should see the same state everywhere.
    const employees = readFileSync("src/app/(dashboard)/hr/employees/page.tsx", "utf8");
    expect(employees).toContain('t("common.noData")');
    expect(employees).not.toContain('t("hr.employees.noMatch")');
  });
});
