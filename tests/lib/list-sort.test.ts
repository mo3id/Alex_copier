import { describe, expect, it } from "vitest";
import { nextSort, orderByOf, resolveSort, sortQuery, type SortSpec } from "@/lib/list-sort";

/**
 * الفرز على المجموعة كلها، مش على الصفحة.
 *
 * The audit log is 6,101 rows across 611 pages. Sorting what the browser holds
 * would order ten rows and call it sorted, so the field and the direction go to
 * the server with the filter and the page number is dropped.
 */
const ALLOWED = ["createdAt", "amount"] as const;
const FALLBACK: SortSpec = { field: "createdAt", dir: "desc" };

describe("the sort a list asks the server for", () => {
  it("defaults to newest first when nothing is asked", () => {
    expect(resolveSort(new URLSearchParams(""), ALLOWED, FALLBACK)).toEqual(FALLBACK);
  });

  it("keeps a field the list offers and its direction", () => {
    expect(resolveSort(new URLSearchParams("sort=amount&dir=asc"), ALLOWED, FALLBACK)).toEqual({ field: "amount", dir: "asc" });
  });

  it("ignores a field the list does not offer", () => {
    // A column name from the query string must never reach the database.
    expect(resolveSort(new URLSearchParams("sort=passwordHash&dir=asc"), ALLOWED, FALLBACK)).toEqual(FALLBACK);
  });

  it("ignores a direction that is not asc or desc", () => {
    expect(resolveSort(new URLSearchParams("sort=amount&dir=sideways"), ALLOWED, FALLBACK)).toEqual({ field: "amount", dir: "asc" });
  });
});

describe("clicking a header", () => {
  it("sorts a new field the way that field reads, then flips", () => {
    expect(nextSort(FALLBACK, "amount", ["createdAt"])).toEqual({ field: "amount", dir: "asc" });
    expect(nextSort({ field: "amount", dir: "asc" }, "amount", ["createdAt"])).toEqual({ field: "amount", dir: "desc" });
    // Clicking the column the list is already ordered by flips it.
    expect(nextSort(FALLBACK, "createdAt", ["createdAt"])).toEqual({ field: "createdAt", dir: "asc" });
  });

  it("keeps every filter and returns to the first page", () => {
    const params = new URLSearchParams("q=فاتورة&from=2026-12-01&page=40");
    const query = new URLSearchParams(sortQuery(params, { field: "amount", dir: "asc" }));
    expect(query.get("q")).toBe("فاتورة");
    expect(query.get("from")).toBe("2026-12-01");
    expect(query.get("page")).toBeNull();
    expect(query.get("sort")).toBe("amount");
    expect(query.get("dir")).toBe("asc");
  });

  it("survives a filter change: the order is in the query string, not in the page", () => {
    const withSort = new URLSearchParams(sortQuery(new URLSearchParams(""), { field: "amount", dir: "desc" }));
    // A filter arriving afterwards keeps the order the reader chose.
    withSort.set("status", "PAID");
    expect(resolveSort(withSort, ALLOWED, FALLBACK)).toEqual({ field: "amount", dir: "desc" });
  });
});

describe("the orderBy handed to Prisma", () => {
  it("takes the direction from the sort and the column from the list", () => {
    expect(orderByOf({ field: "amount", dir: "desc" }, { amount: { amount: "asc" } })).toEqual({ amount: "desc" });
    expect(orderByOf({ field: "createdAt", dir: "asc" }, { createdAt: { createdAt: "desc" } })).toEqual({ createdAt: "asc" });
    // A relation keeps its shape and only the direction changes.
    expect(
      orderByOf({ field: "customer", dir: "asc" }, { customer: { customer: { name: "desc" } } }),
    ).toEqual({ customer: { name: "asc" } });
  });

  it("refuses a field the list has no column for", () => {
    expect(() => orderByOf({ field: "nope", dir: "asc" }, { amount: { amount: "asc" } })).toThrow();
  });
});
