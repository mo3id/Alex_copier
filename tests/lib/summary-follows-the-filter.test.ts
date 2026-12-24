import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const page = (path: string) => readFileSync(path, "utf8");

/**
 * A summary card that counts a different set from the table under it is worse
 * than no card: the accountant reads a total that does not match the rows on
 * screen. Every page here has a filter and a summary strip, so every figure has
 * to be derived from the filtered set.
 */
describe("summary cards follow the filter", () => {
  const CLIENT_FILTERED = [
    "src/app/(dashboard)/investors/page.tsx",
    "src/app/(dashboard)/hr/leaves/page.tsx",
    "src/app/(dashboard)/hr/employees/page.tsx",
    "src/app/(dashboard)/trade-ins/page.tsx",
    "src/app/(dashboard)/service-requests/page.tsx",
    "src/app/(dashboard)/engineers/page.tsx",
    "src/app/(dashboard)/settlements/page.tsx",
    "src/app/(dashboard)/warehouses/page.tsx",
    "src/app/(dashboard)/suppliers/balances/page.tsx",
    "src/app/(dashboard)/customers/balances/page.tsx",
  ];

  for (const file of CLIENT_FILTERED) {
    it(`${file} counts the filtered rows`, () => {
      const source = page(file);
      const at = source.indexOf("const stats = ");
      expect(at, `${file} has no stats block`).toBeGreaterThan(-1);
      const statsBlock = source.slice(at, at + 1200);
      expect(statsBlock).toContain("filtered");
    });
  }

  it("the workshop cards come from the server, not from the rows already loaded", () => {
    const source = page("src/app/(dashboard)/workshop/page.tsx");
    // The cards read the response's stats, which the route counts over the same
    // where clause as the list.
    expect(source).toContain("const stats = movementStats;");
    expect(source).not.toMatch(/const total = movements\.length/);
    // The page refetches when a filter changes, so the cards and the rows are
    // always the same query.
    expect(source).toMatch(/\[search, movementTypeFilter, engineerFilter, customerFilter, dateFrom, dateTo, receiptFilter, page\]/);
    // Date filters reach the server; they used to be ignored by the local slice.
    expect(source).toContain('params.set("dateFrom", dateFrom)');
  });
});

describe("workshop workbook values", () => {
  const source = page("src/app/(dashboard)/workshop/page.tsx");

  const exportStart = source.indexOf("const exportMovements");
  const exportEnd = source.indexOf("\n  const ", exportStart + 1);
  const exportBlock = source.slice(exportStart, exportEnd);

  it("writes a number in the movement-type columns, not the screen's tick", () => {
    // The table keeps its tick glyph; the workbook must not carry it.
    expect(exportBlock).not.toContain('"✓"');
    expect(source).toContain('m.movementType === "SALE" ? "1" : ""');
    expect(source).toContain('m.movementType === "REPLACEMENT" ? "1" : ""');
    expect(source).toContain('m.movementType === "RETURN" ? "1" : ""');
  });

  it("exports the receipt time as a Cairo date cell instead of a raw ISO instant", () => {
    expect(source).toContain('m.receivedAt ? formatEgyptDateTimeISO(m.receivedAt) : ""');
    expect(source).not.toContain("new Date(m.receivedAt).toISOString()");
    const types = /columnTypes=\{\[([^\]]*)\]\}/.exec(source)?.[1] ?? "";
    const columns = types.split(",").map((entry) => entry.trim().replace(/"/g, ""));
    // date, engineer, customer, description, requestedBy, sale, replacement,
    // return, performedBy, receivedBy, receivedAt
    expect(columns).toHaveLength(11);
    expect(columns[0]).toBe("date");
    expect(columns[5]).toBe("number");
    expect(columns[10]).toBe("datetime");
  });
});
