import type { SortSpec } from "./list-sort";

/**
 * ترتيب قائمة الموردين.
 *
 * The supplier endpoint builds the whole filtered list and then takes a page
 * from it, so the order is applied to the whole list before the window. The
 * comparison lives here rather than inside the route so it can be tested: a
 * header that flips its arrow without moving a row is exactly what the tester
 * caught on the other lists.
 */
export interface SupplierSortRow {
  name: string;
  balance?: number | null;
  ordersCount?: number | null;
}

export const SUPPLIER_SORT_FIELDS = ["name", "balance", "ordersCount"] as const;

export function sortSuppliers<T extends SupplierSortRow>(rows: T[], sort: SortSpec): T[] {
  const dir = sort.dir === "asc" ? 1 : -1;
  const field = sort.field as (typeof SUPPLIER_SORT_FIELDS)[number];
  return [...rows].sort((a, b) => {
    if (field === "name") return a.name.localeCompare(b.name, "ar") * dir;
    const left = field === "ordersCount" ? (a.ordersCount ?? 0) : (a.balance ?? 0);
    const right = field === "ordersCount" ? (b.ordersCount ?? 0) : (b.balance ?? 0);
    return (left - right) * dir;
  });
}
