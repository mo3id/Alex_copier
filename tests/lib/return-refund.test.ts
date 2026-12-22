import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import path from "path";
import { splitReturnRefund } from "@/lib/return-refund";

/**
 * The production walk found a purchase return paying cash on an invoice that was
 * never paid: the payable went down AND 200 EGP arrived in the treasury, with no
 * entry behind it. These cases pin the split in both directions.
 */
describe("return refund split", () => {
  it("pays no cash on an invoice that was never paid", () => {
    expect(splitReturnRefund({ total: 200, cashPaid: 0 })).toEqual({ refundCash: 0, refundToDebt: 200 });
  });

  it("pays the whole return in cash when the invoice was paid in full", () => {
    expect(splitReturnRefund({ total: 200, cashPaid: 500 })).toEqual({ refundCash: 200, refundToDebt: 0 });
  });

  it("splits a partly paid invoice: cash up to the paid amount, the rest on the balance", () => {
    expect(splitReturnRefund({ total: 500, cashPaid: 300 })).toEqual({ refundCash: 300, refundToDebt: 200 });
  });

  it("never refunds more cash than the invoice still holds after earlier returns", () => {
    // 500 paid, an earlier return already took 400 back, so only 100 is left.
    expect(splitReturnRefund({ total: 300, cashPaid: 500, earlierReturnsTotal: 400 })).toEqual({
      refundCash: 100,
      refundToDebt: 200,
    });
  });

  it("pays nothing twice once the whole paid amount is already back", () => {
    expect(splitReturnRefund({ total: 100, cashPaid: 200, earlierReturnsTotal: 200 })).toEqual({
      refundCash: 0,
      refundToDebt: 100,
    });
  });

  it("rounds to piastres and never goes negative", () => {
    expect(splitReturnRefund({ total: 33.335, cashPaid: 10.005 })).toEqual({ refundCash: 10.01, refundToDebt: 23.33 });
    expect(splitReturnRefund({ total: -5, cashPaid: -10 })).toEqual({ refundCash: 0, refundToDebt: 0 });
  });
});

describe("the purchase-return approval uses the split", () => {
  const route = readFileSync(path.resolve(__dirname, "../../src/app/api/returns/[id]/route.ts"), "utf8");
  it("computes the refund from what the order actually paid", () => {
    expect(route).toMatch(/splitReturnRefund\(\{[\s\S]{0,160}cashPaid: Number\(purchaseOrder\?\.paidAmount \?\? 0\)/);
  });
  it("posts no receipt when nothing was paid", () => {
    expect(route).toMatch(/if \(refundCash > 0\) \{/);
  });
  it("puts the cash on the supplier so it nets against the payable", () => {
    expect(route).toMatch(/partyType: "SUPPLIER",\s*supplierId: existing\.supplierId/);
  });
  it("names the return document in the voucher description", () => {
    expect(route).toMatch(/رد مبلغ مرتجع مشتريات \$\{existing\.returnNumber \?\? id\}/);
  });
  it("books cash and payable separately instead of the whole return on the payable", () => {
    // The split now comes from purchaseReturnJournalSplit: the supplier is
    // relieved by the return value, cash by what was actually refunded, and the
    // two are separate lines.
    expect(route).toMatch(/purchaseReturnJournalSplit\(\{/);
    expect(route).toMatch(/refundToDebt,\s*refundCash,\s*inventoryCost/);
  });
  it("relieves inventory at the received cost and parks the difference on the price-difference account", () => {
    expect(route).toMatch(/resolvePurchaseReturnCost\(tx as never/);
    // The variance line itself is built by the helper, which the route maps
    // through the company's own chart by role.
    expect(route).toMatch(/split\.map\(async \(line\)/);
    expect(route).toMatch(/line\.role/);
  });
});

describe("a purchase return asks which treasury receives the cash", () => {
  const route = readFileSync(path.resolve(__dirname, "../../src/app/api/returns/[id]/route.ts"), "utf8");
  const page = readFileSync(path.resolve(__dirname, "../../src/app/(dashboard)/returns/page.tsx"), "utf8");
  it("honours a treasury the screen sends", () => {
    expect(route).toMatch(/typeof body\.treasuryId === "string" && body\.treasuryId/);
    expect(route).toMatch(/validateTreasuryForCompany\(tx, requestedTreasuryId, existing\.companyId\)/);
  });
  it("falls back to the company default when the screen sends none", () => {
    expect(route).toMatch(/await requireCompanyTreasury\(tx, existing\.companyId\)/);
  });
  it("opens a picker before approving a purchase return", () => {
    expect(page).toMatch(/target\?\.type === "PURCHASE_RETURN"/);
    expect(page).toMatch(/treasuryId: approveTreasuryId/);
  });
});
