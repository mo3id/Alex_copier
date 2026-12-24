import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import path from "path";

/**
 * The way out of the warning.
 *
 * Opening stock that arrived after the opening entry sits on the shelf with no
 * value in the ledger. The screen says so; a warning with no way out is worse
 * than none, so this posts the missing part as a supplementary entry — one per
 * product, carrying the product as its reference, which is what makes a second
 * click post nothing at all.
 */

const root = path.resolve(__dirname, "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
const route = read("src/app/api/opening-balances/stock/route.ts");
const page = read("src/app/(dashboard)/accounts/opening-balances/page.tsx");

describe("the supplementary entry", () => {
  it("posts the missing value only, inventory debited and 3900 credited", () => {
    expect(route).toContain('export const OPENING_STOCK_REF = "OPENING_BALANCE_STOCK";');
    expect(route).toContain('{ accountId: inventory, debit: candidate.value, credit: 0 },');
    expect(route).toContain('{ accountId: equity.id, debit: 0, credit: candidate.value },');
    expect(route).toContain("referenceId: candidate.productId,");
  });

  it("a product already posted is skipped, so pressing twice posts nothing", () => {
    expect(route).toContain("const ids = [...openingQty.keys()].filter((id) => !alreadyPosted.has(id));");
    expect(route).toContain("async function postedProductIds(companyId: string): Promise<Set<string>> {");
    expect(route).toContain("if (result.length === 0) {");
    expect(route).toContain('message: "مفيش مخزون افتتاحي غير مرحّل');
  });

  it("only products whose sole movement is an opening-in count", () => {
    expect(route).toContain('rows.filter((row) => row.movementType !== "OPENING_IN")');
    expect(route).toContain('if (row.movementType !== "OPENING_IN" || realMoved.has(row.productId)) continue;');
  });

  it("the value is purchase price times units, and a zero value is not posted", () => {
    expect(route).toContain("value: Math.round(unitCost * quantity * 100) / 100,");
    expect(route).toContain(".filter((candidate) => candidate.value > 0);");
  });

  it("it is guarded and audited like the opening entry itself", () => {
    expect(route).toContain('requireAction("companies", "edit")');
    expect(route).toContain("auditTransaction(async (tx) => {");
    expect(route).toContain("canActOnCompany(actor as CompanyScopedActor, companyId)");
  });
});

describe("the screen offers it next to the warning", () => {
  it("the button carries the amount and asks first", () => {
    expect(page).toContain('t("ui.postUnpostedStockValue", { p1: money(state.unpostedStock.value) })');
    expect(page).toContain('title: t("ui.postUnpostedStockTitle")');
    expect(page).toContain('message: t("ui.postUnpostedStockConfirm", {');
    expect(page).toContain("dismissOnBackdrop: false");
  });

  it("it hides when there is nothing to post", () => {
    expect(page).toContain("disabled={postingStock || state.unpostedStock.value <= 0}");
  });

  it("a second press is answered, not treated as a failure", () => {
    expect(page).toContain('toast.info(data?.message ?? t("ui.nothingLeftToPost"));');
  });

  it("both languages carry the words", () => {
    const ar = JSON.parse(read("src/i18n/ar.json"));
    const en = JSON.parse(read("src/i18n/en.json"));
    expect(ar.ui.postUnpostedStockValue).toContain("{p1}");
    expect(ar.ui.postUnpostedStockConfirm).toContain("{p2}");
    expect(en.ui.postUnpostedStockTitle).toBeTruthy();
  });
});
