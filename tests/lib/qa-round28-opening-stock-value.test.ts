import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import path from "path";

/**
 * Opening stock that was never valued in the books.
 *
 * The opening-balances screen used to offer only products with NO stock
 * movement at all. A product entered through the stock screen's «رصيد افتتاحي»
 * movement — or through the product import, which writes the same movement —
 * counted as "moved" and was skipped, so its value never reached the ledger and
 * nothing ever posted it. Momen's decision (24/12): the entry stays single, the
 * screen counts products whose only movement is OPENING_IN, and anything with a
 * real movement is left out so the same value is never posted twice.
 */

const root = path.resolve(__dirname, "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
const route = read("src/app/api/opening-balances/route.ts");
const page = read("src/app/(dashboard)/accounts/opening-balances/page.tsx");

describe("what counts as opening stock", () => {
  it("an opening-in movement is not a real movement", () => {
    expect(route).toContain('where: { warehouse: { companyId }, movementType: { not: "OPENING_IN" } },');
    expect(route).toContain("const openingStock = stock.filter(\n    (row) => Number(row.quantity) > 0 && !movedProductIds.has(row.productId),\n  );");
  });

  it("the value is purchase price times quantity, the same figure the entry posts", () => {
    expect(route).toContain("const stockValue = openingStock.reduce(");
    expect(route).toContain("Number(row.product?.purchasePrice ?? 0) * Number(row.quantity ?? 0)");
  });

  it("nothing is posted by the stock movement itself", () => {
    // One value, one entry: the movement records units, this screen posts value.
    expect(route).toContain("stockValue,");
    expect(route).toContain('resolveAccountId(tx, companyId, "INVENTORY")');
  });
});

describe("stock that arrived after the entry was posted is said out loud", () => {
  it("the route reports it with its numbers", () => {
    expect(route).toContain("unpostedStock: {");
    expect(route).toContain("value: Math.round(stockValue * 100) / 100,");
  });

  it("the screen shows it as not posted, not as nothing to do", () => {
    expect(page).toContain("{state.unpostedStock && state.unpostedStock.count > 0 && (");
    expect(page).toContain('t("ui.unpostedOpeningStock"');
    expect(page).toContain('role="alert"');
  });

  it("both languages carry the words", () => {
    const ar = JSON.parse(read("src/i18n/ar.json"));
    const en = JSON.parse(read("src/i18n/en.json"));
    expect(ar.ui.unpostedOpeningStock).toContain("{p1}");
    expect(ar.ui.unpostedOpeningStock).toContain("{p2}");
    expect(en.ui.unpostedOpeningStock).toContain("not in the books");
  });
});
