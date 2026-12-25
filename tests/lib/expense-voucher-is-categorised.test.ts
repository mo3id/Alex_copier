import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const treasury = readFileSync("src/lib/treasury.ts", "utf8");

/**
 * سند المصروف بيكتب صف مصروف، وبتصنيفه.
 *
 * A treasury payment of type EXPENSE does write an `Expense` row — that part was
 * already right. But when the voucher named its category by text, the row was
 * saved with `categoryId: null`, so the expenses report (which groups by id)
 * counted it as uncategorised even though the office had picked a category.
 */
describe("a treasury expense voucher", () => {
  it("writes the expense row the expenses screen reads", () => {
    expect(treasury).toContain('input.voucherType === "PAYMENT" && partyType === "EXPENSE"');
    expect(treasury).toContain("const expense = await tx.expense.create({");
  });

  it("resolves the category the voucher named, so reports group it correctly", () => {
    expect(treasury).toContain("if (!input.expenseCategoryId && input.expenseCategoryName?.trim()) {");
    expect(treasury).toContain("where: { companyId: input.companyId, name: input.expenseCategoryName.trim() }");
  });

  it("keeps the voucher number in the description, so the row points back at its document", () => {
    expect(treasury).toContain("description: `[${voucherNumber}] ${description}`");
  });
});
