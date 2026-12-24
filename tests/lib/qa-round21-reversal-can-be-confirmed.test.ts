import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import path from "path";

/**
 * A wrong approved return must be reversible.
 *
 * The production walk pressed «عكس الاعتماد» and got a flat refusal: the units
 * had to come back out of a store that no longer held them, so the system said
 * no and the mistake stayed. The reversal now asks once with the numbers, then
 * goes through and lets the balance land negative — like every other stock
 * warning in the system.
 */

const root = path.resolve(__dirname, "../..");
const route = readFileSync(path.join(root, "src/app/api/returns/[id]/route.ts"), "utf8");
const page = readFileSync(path.join(root, "src/app/(dashboard)/returns/page.tsx"), "utf8");

describe("the reversal asks before refusing", () => {
  it("answers 409 with the numbers instead of a dead end", () => {
    expect(route).toContain('code: "NEGATIVE_STOCK_CONFIRM_REQUIRED"');
    expect(route).toContain("needsConfirmation: true");
    expect(route).toContain("resultingBalance");
  });

  it("goes through when the person confirms", () => {
    expect(route).toContain("const allowNegativeStock = body.allowNegativeStock === true;");
    expect(route).toContain("if (!allowNegativeStock) {");
    // The confirmed path writes the balance down even below zero, and creates
    // the row when the store has none at all.
    expect(route).toContain("create: { warehouseId: existing.warehouseId, productId: existing.productId, quantity: -existing.quantity }");
  });

  it("keeps every other stock guard refusing", () => {
    // Approving a purchase return still throws the plain guard.
    expect(route).toContain('throw await negativeStockFailure(tx, existing, "اعتماد مرتجع المشتريات", available);');
  });

  it("the screen shows the question and re-sends with the confirmation", () => {
    expect(page).toContain('data?.code === "NEGATIVE_STOCK_CONFIRM_REQUIRED"');
    expect(page).toContain("allowNegativeStock: true");
    expect(page).toContain("dismissOnBackdrop: false");
  });
});
