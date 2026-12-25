import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isReversalReferenceType, reversalLabel } from "@/lib/journal-reversal-entry";

/**
 * D21 decision: the pair stays — the original and one reversal are the audit
 * trail — and the reader gets a badge on the reversal row and a filter that folds
 * the pairs out of the list without touching the books.
 */
const route = readFileSync("src/app/api/accounting/journal/route.ts", "utf8");
const page = readFileSync("src/app/(dashboard)/accounting/journal/page.tsx", "utf8");

describe("reversals in the journal", () => {
  it("knows a reversal by its reference type", () => {
    expect(isReversalReferenceType("PurchaseOrderReversal")).toBe(true);
    expect(isReversalReferenceType("EXPENSE_VOUCHER_REVERSAL")).toBe(true);
    expect(isReversalReferenceType("SALES_ORDER")).toBe(false);
    expect(isReversalReferenceType(null)).toBe(false);
    expect(reversalLabel("TREASURY_TX_REVERSAL")).toBe("عكس قيد");
  });

  it("the filter is off unless the reader asks for it", () => {
    expect(route).toContain('searchParams.get("hideReversals") === "1"');
    // A null reference type is a real entry, not a reversal: it must survive.
    expect(route).toContain("{ referenceType: null }");
  });

  it("the screen carries the badge and the toggle", () => {
    expect(page).toContain("عكس قيد");
    expect(page).toContain("إخفاء القيود الملغاة");
    expect(page).toContain('params.set("hideReversals", "1")');
  });
});
