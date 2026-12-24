import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import path from "path";

/**
 * The return screen has to describe what approval really does.
 *
 * It used to say a cash invoice comes back as cash and a credit invoice only
 * lowers the balance. A real 1,200 invoice with 1,000 paid, fully returned,
 * cleared 200 of debt AND paid 1,000 out of the treasury with a voucher. The
 * screen now says that, and shows the two numbers before anything is approved.
 */

const root = path.resolve(__dirname, "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
const page = read("src/app/(dashboard)/returns/page.tsx");
const api = read("src/app/api/returns/sales-orders/route.ts");
const ar = JSON.parse(read("src/i18n/ar.json"));

describe("the words match the accounting", () => {
  const text = ar.ui.theQuantityWillBeAdded as string;

  it("no longer claims a credit invoice only lowers the balance", () => {
    expect(text).not.toContain("الآجلة بتقلّل دين العميل");
  });

  it("says the paid part comes back in cash with a voucher", () => {
    expect(text).toContain("نقدًا");
    expect(text).toContain("سند صرف");
    expect(text).toContain("دين العميل");
  });
});

describe("the screen shows the split before approval", () => {
  it("reads what was actually paid from the invoice", () => {
    expect(api).toContain("paidAmount: order.paidAmount");
    expect(api).toContain("creditUsed: order.creditUsed");
    expect(page).toContain("paidAmount?: number | null");
  });

  it("splits the same way the approval does", () => {
    expect(page).toContain("const cashPaid = Math.max(0, Number(selectedInvoice.paidAmount ?? 0) - Number(selectedInvoice.creditUsed ?? 0));");
    expect(page).toContain("const nonCashPool = Math.max(0, invoiceTotal - cashPaid);");
    expect(page).toContain("const toDebt = Math.min(expectedReturnValue, nonCashPool);");
  });

  it("prints both numbers", () => {
    expect(page).toContain('t("ui.refundSplitExpected"');
    expect(ar.ui.refundSplitExpected).toContain("{p1}");
    expect(ar.ui.refundSplitExpected).toContain("{p2}");
    // The line now names both choices, because the approval asks which one.
    expect(ar.ui.refundSplitExpected).toContain("رصيد دائن");
    expect(ar.ui.refundSplitExpected).toContain("استرداد نقدي");
    expect(ar.ui.refundSplitExpected).toContain("دينه");
  });
});
