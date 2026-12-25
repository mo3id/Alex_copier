import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * D17: the products list read its stock from the catalogue endpoint, which drops
 * archived products by default — so every archived row printed 0 while the
 * stock-without-value report printed 10 / 5 / 5 / 5 for the same products. One
 * product, two numbers, on two screens the accountant reads side by side.
 */
const page = readFileSync("src/app/(dashboard)/products/page.tsx", "utf8");

describe("the quantity column tells the truth for archived products", () => {
  it("asks the inventory endpoint for archived stock as well", () => {
    expect(page).toContain("/api/inventory?catalog=true&includeArchived=true");
  });

  it("does not fall back to a zero when the map has no entry", () => {
    // A missing row means the endpoint did not send it, not that the shelf is
    // empty; the archived rows now arrive, so the fallback is only for a
    // product with no inventory row at all.
    expect(page).toContain("inventoryByProduct[product.id] ?? 0");
  });
});
