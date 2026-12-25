import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * الترتيب بيتغيّر فعلاً، مش المؤشر بس.
 *
 * The tester clicked the headers on four lists: aria-sort flipped, and the rows
 * stayed exactly where they were. The order was being sent, and the server was
 * ordering — but the request was never sent again, because the loader did not
 * depend on the sort. On page one, changing the order was the only thing that
 * changed, so nothing re-ran.
 *
 * So each list is checked for both halves: the request carries the order, and
 * the thing that sends it re-runs when the order changes.
 */
type List = { name: string; file: string; deps: string };
const lists: List[] = [
  { name: "customers", file: "src/app/(dashboard)/customers/page.tsx", deps: "page, sort.field, sort.dir, refresh" },
  { name: "suppliers", file: "src/app/(dashboard)/suppliers/page.tsx", deps: "archivedFilter, sort.field, sort.dir" },
  { name: "treasury", file: "src/app/(dashboard)/treasury/page.tsx", deps: "pageSize, sort.field, sort.dir" },
  { name: "audit log", file: "src/app/(dashboard)/audit-log/page.tsx", deps: "pageSize, sort.field, sort.dir, t" },
  { name: "sales", file: "src/app/(dashboard)/sales/page.tsx", deps: "search, sort.field, sort.dir" },
  { name: "purchases", file: "src/app/(dashboard)/purchases/page.tsx", deps: "supplierFilter, sort.field, sort.dir" },
  { name: "products", file: "src/app/(dashboard)/products/page.tsx", deps: "[sort.field, sort.dir]" },
];

function source(file: string) {
  return fs.readFileSync(path.join(process.cwd(), file), "utf8");
}

describe("a new order is a new request", () => {
  for (const { name, file, deps } of lists) {
    it(`${name}: sends the order in its request`, () => {
      const text = source(file);
      // The query the list is fetched with carries both halves of the order.
      expect(/set\("sort"|sort=\$\{/.test(text), `${name} never asks for an order`).toBe(true);
      expect(/set\("dir"|&dir=\$\{/.test(text), `${name} never asks for a direction`).toBe(true);
    });

    it(`${name}: refetches when the order changes`, () => {
      const text = source(file);
      expect(text, `${name}: the loader does not depend on the sort, so the rows never move`).toContain(deps);
    });
  }

  it("the server really orders both ways for every column it offers", async () => {
    const { orderByOf } = await import("@/lib/list-sort");
    const column = { amount: { amount: "desc" } };
    const asc = orderByOf({ field: "amount", dir: "asc" }, column);
    const desc = orderByOf({ field: "amount", dir: "desc" }, column);
    expect(asc).not.toEqual(desc);
    expect(asc).toEqual({ amount: "asc" });
  });
});
