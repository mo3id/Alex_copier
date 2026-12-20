import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import path from "path";
import { purchaseShippingDescription } from "@/lib/purchase-shipping";

const src = (rel: string) => readFileSync(path.resolve(__dirname, "../../src", rel), "utf8");

/**
 * Round of 20 Dec 2026. Every test here pins one defect the production walk
 * found, so the behaviour cannot quietly come back.
 */
describe("shipping voucher names the purchase order, not an internal id", () => {
  it("uses the order number when the order has one", () => {
    expect(
      purchaseShippingDescription({ id: "cmxw9jg3q000x08kwql69eu43", orderNumber: "PO-2026-000002" }),
    ).toBe("مصاريف نقل فاتورة شراء #PO-2026-000002");
  });

  it("falls back to the invoice number, then to the id", () => {
    expect(purchaseShippingDescription({ id: "abcdefgh1234", invoiceNumber: "INV-9" })).toBe(
      "مصاريف نقل فاتورة شراء #INV-9",
    );
    expect(purchaseShippingDescription({ id: "abcdefgh1234" })).toBe("مصاريف نقل فاتورة شراء #abcdefgh");
  });

  it("both purchase routes hand the order number to the shipping sync", () => {
    for (const rel of ["app/api/purchases/route.ts", "app/api/purchases/[id]/route.ts"]) {
      expect(src(rel)).toMatch(/orderNumber: (created|updated)\.orderNumber/);
    }
  });
});

describe("creating a product writes no zero-quantity stock movement", () => {
  const route = src("app/api/products/route.ts");
  it("guards the movement behind a positive opening quantity", () => {
    expect(route).toMatch(/if \(quantityValue > 0\) \{\s*await tx\.stockMovement\.create/);
  });
});

describe("deleting a contract that collected money says so", () => {
  const page = src("app/(dashboard)/contracts/page.tsx");
  it("asks with the collected amount instead of the generic confirm", () => {
    expect(page).toContain('t("contracts.deleteWithCollection"');
    expect(page).toMatch(/const collected = Number\(contract\?\.amountPaid \?\? 0\)/);
  });
});

describe("the quick-add form cannot block the parent form", () => {
  const component = src("components/SelectWithAdd.tsx");
  it("does not mark its own fields required for native validation", () => {
    expect(component).not.toMatch(/required=\{field\.required\}/);
  });
  it("closes once an existing record is picked", () => {
    expect(component).toMatch(/valueAtOpen/);
    expect(component).toMatch(/if \(value && value !== valueAtOpen\.current\) setShowQuickAdd\(false\)/);
  });
});

describe("a supplier payment records the treasury it left", () => {
  const modal = src("components/RecordSupplierPaymentModal.tsx");
  it("offers a treasury picker and requires it", () => {
    expect(modal).toMatch(/const \[treasuryId, setTreasuryId\]/);
    expect(modal).toContain('t("ui.chooseTheTreasuryToPayFrom")');
    expect(modal).toMatch(/\/api\/treasury\?includeShared=true/);
  });
  it("scopes the treasury list to the supplier's own company", () => {
    expect(modal).toMatch(/const effectiveCompanyId = companyId \|\| supplier\?\.companyId \|\| ""/);
    expect(modal).toMatch(/tr\.companyId === effectiveCompanyId \|\| tr\.companyId === null/);
  });
  it("sends the chosen treasury with the payment", () => {
    const sends = modal.match(/treasuryId: treasuryId \|\| undefined/g) ?? [];
    expect(sends.length).toBe(2); // first attempt + overdraft retry
  });
});
