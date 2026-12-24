import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import path from "path";

/**
 * The opening-stock trap, closed from both ends.
 *
 * A manual «رصيد افتتاحي» movement records units and no entry: the value is
 * posted once from the opening-balances screen. Nothing said so, and the report
 * that finds the gap listed the row and left the accountant to work out where
 * to go. Now the movement form says it with a way there, and the report posts
 * the missing value from the row itself.
 */

const root = path.resolve(__dirname, "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
const inventory = read("src/app/(dashboard)/inventory/page.tsx");
const report = read("src/app/(dashboard)/reports/stock-without-value/page.tsx");
const route = read("src/app/api/opening-balances/stock/route.ts");

describe("the movement form warns before the trap", () => {
  it("picking «رصيد افتتاحي» explains that it posts no entry", () => {
    expect(inventory).toContain('{form.movementType === "OPENING_IN" && (');
    expect(inventory).toContain('t("ui.openingInIsNotAnEntryTitle")');
    expect(inventory).toContain('t("ui.openingInIsNotAnEntryBody")');
  });

  it("and takes him to the screen that does post it", () => {
    expect(inventory).toContain('href="/accounts/opening-balances"');
    expect(inventory).toContain('t("ui.goToOpeningBalances")');
  });
});

describe("the report repairs from where the problem shows", () => {
  it("every row with no entry gets its own button", () => {
    expect(report).toContain('r.reason === "no-entry" && r.value > 0 ? (');
    expect(report).toContain('ar ? "رحّل قيمته" : "Post its value"');
  });

  it("it posts that product only, after a confirmation with the number", () => {
    expect(report).toContain("productIds: [row.productId]");
    expect(report).toContain('t("ui.postUnpostedStockRowConfirm"');
    expect(report).toContain("notifyDataChanged([\"inventory\", \"products\"]);");
  });

  it("the endpoint honours a single product and still refuses a double post", () => {
    expect(route).toContain("const only = Array.isArray(body?.productIds)");
    expect(route).toContain(".filter(\n        (candidate) => !only || only.has(candidate.productId),\n      );");
  });

  it("both languages carry the words", () => {
    const ar = JSON.parse(read("src/i18n/ar.json"));
    const en = JSON.parse(read("src/i18n/en.json"));
    expect(ar.ui.openingInIsNotAnEntryBody).toContain("الأرصدة الافتتاحية");
    expect(ar.ui.postUnpostedStockRowConfirm).toContain("{p1}");
    expect(en.ui.goToOpeningBalances).toContain("opening balances");
  });
});
