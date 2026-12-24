import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import path from "path";
import { returnSettlementSplit } from "@/lib/return-settlement";

/**
 * A return gives the money back the way the person approving chooses.
 *
 * The rule used to be hard-coded: whatever the customer had paid above what he
 * still owed left the treasury as a payment voucher, every time. A shop that
 * would rather keep the money with the customer — the normal case — had no way
 * to say so. Now the approval asks, with the number for each choice.
 */

const root = path.resolve(__dirname, "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

// The case from the production walk: 1,200 invoice, 1,000 paid, 600 returned.
const PARTLY_PAID = { returnTotal: 600, invoiceTotal: 1200, paidAmount: 1000, creditUsed: 0 };

describe("credit is the default and moves no cash", () => {
  it("clears the debt and turns the paid excess into credit", () => {
    const split = returnSettlementSplit({ ...PARTLY_PAID, settlement: "credit" });
    expect(split.cash).toBe(0);
    expect(split.toDebt).toBe(200);
    expect(split.excess).toBe(400);
    expect(split.toBalance).toBe(600);
    expect(split.hasChoice).toBe(true);
  });

  it("is what an approval does when nothing says otherwise", () => {
    expect(returnSettlementSplit(PARTLY_PAID).cash).toBe(0);
    expect(returnSettlementSplit({ ...PARTLY_PAID, settlement: null }).cash).toBe(0);
  });
});

describe("cash pays the excess out of the treasury", () => {
  it("pays 400 and clears only the 200 still owed", () => {
    const split = returnSettlementSplit({ ...PARTLY_PAID, settlement: "cash" });
    expect(split.cash).toBe(400);
    expect(split.toDebt).toBe(200);
    expect(split.toBalance).toBe(200);
  });

  it("never pays out more than was actually paid", () => {
    // A return bigger than the whole paid amount: the debt absorbs the rest.
    const split = returnSettlementSplit({
      returnTotal: 1200,
      invoiceTotal: 1200,
      paidAmount: 1000,
      creditUsed: 0,
      settlement: "cash",
    });
    expect(split.cash).toBe(1000);
    expect(split.toDebt).toBe(200);
  });
});

describe("the cases the old split pinned, kept", () => {
  it("pays no cash on an invoice that was never paid", () => {
    const split = returnSettlementSplit({ returnTotal: 200, invoiceTotal: 500, paidAmount: 0, settlement: "cash" });
    expect(split.cash).toBe(0);
    expect(split.toDebt).toBe(200);
  });

  it("pays the whole return in cash when the invoice was paid in full", () => {
    const split = returnSettlementSplit({ returnTotal: 200, invoiceTotal: 500, paidAmount: 500, settlement: "cash" });
    expect(split.cash).toBe(200);
    expect(split.toDebt).toBe(0);
  });

  it("counts an earlier approved return first so the same money is not paid twice", () => {
    // 500 paid, 300 already returned: only 200 of cash is left to give back.
    const split = returnSettlementSplit({
      returnTotal: 300,
      invoiceTotal: 500,
      paidAmount: 500,
      earlierReturnsTotal: 300,
      settlement: "cash",
    });
    expect(split.cash).toBe(200);
    expect(split.toBalance).toBe(100);
  });
});

describe("an unpaid invoice has nothing to choose", () => {
  it("clears the debt only", () => {
    const split = returnSettlementSplit({
      returnTotal: 600,
      invoiceTotal: 1200,
      paidAmount: 0,
      creditUsed: 0,
      settlement: "cash",
    });
    expect(split.cash).toBe(0);
    expect(split.toDebt).toBe(600);
    expect(split.hasChoice).toBe(false);
  });

  it("a return with no invoice behind it is a pure credit note", () => {
    const split = returnSettlementSplit({ returnTotal: 500, settlement: "credit" });
    expect(split.cash).toBe(0);
    expect(split.toBalance).toBe(500);
    expect(split.hasChoice).toBe(false);
  });

  it("money used under the account counts as unpaid, not as cash", () => {
    const split = returnSettlementSplit({
      returnTotal: 300,
      invoiceTotal: 1000,
      paidAmount: 1000,
      creditUsed: 400,
      settlement: "cash",
    });
    // 600 was real cash and 400 was account credit, so 400 of the invoice was
    // still uncovered: a 300 return clears debt and pays nothing out.
    expect(split.cash).toBe(0);
    expect(split.toDebt).toBe(300);
    expect(split.hasChoice).toBe(false);
  });
});

describe("the approval path uses the choice", () => {
  const route = read("src/app/api/returns/[id]/route.ts");

  it("reads settlement and defaults to credit", () => {
    expect(route).toContain('const settlement: "credit" | "cash" = body.settlement === "cash" ? "cash" : "credit";');
  });

  it("posts the voucher only for cash", () => {
    expect(route).toContain('if (settlement === "cash" && refundCash > 0)');
  });

  it("credits the whole return to the balance on credit", () => {
    expect(route).toContain("const balanceCredit = split.toBalance;");
  });

  it("the screen offers the choice and the number changes with it", () => {
    const page = read("src/app/(dashboard)/returns/page.tsx");
    expect(page).toContain("settleTarget");
    expect(page).toContain('t("ui.settlementCredit")');
    expect(page).toContain('t("ui.settlementCash")');
    expect(page).toContain('t("ui.settlementCreditLine"');
    expect(page).toContain('t("ui.settlementCashLine"');
  });

  it("the record is loaded before the dialog, so the choice cannot be skipped", () => {
    const page = read("src/app/(dashboard)/returns/page.tsx");
    // A list row without its invoice used to fall through to the plain
    // confirmation and approve on credit without ever asking.
    expect(page).toContain("const record = await loadReturnRecord(id);");
    expect(page).toContain("const loadReturnRecord = async (id: string)");
    expect(page).toContain("`/api/returns/${id}`");
  });

  it("the approval records which way it was settled", () => {
    const route = read("src/app/api/returns/[id]/route.ts");
    expect(route).toContain('...(status === "APPROVED" ? { settlementMode: settlement.toUpperCase() } : {}),');
    const page = read("src/app/(dashboard)/returns/page.tsx");
    expect(page).toContain('t("ui.howWasItSettled")');
  });

  it("no excess paid means no question", () => {
    const page = read("src/app/(dashboard)/returns/page.tsx");
    // The gate has to be the excess, not the credit-mode cash figure.
    expect(page).toContain('if (!settlementSplitFor(record, "credit").hasChoice)');
    expect(page).not.toContain("if (settlementSplitFor(record).cash <= 0)");
  });

  it("the split is asked in the mode being shown, so cash is a real number", () => {
    const page = read("src/app/(dashboard)/returns/page.tsx");
    // Credit mode always has cash 0; asking without the mode made the gate
    // always true and the dialog never opened. Seen on the live site.
    expect(page).toContain('settlement: mode ?? (record.settlementMode === "cash" ? "cash" : "credit"),');
    expect(page).toContain('const creditSplit = settlementSplitFor(settleTarget, "credit");');
    expect(page).toContain('const cashSplit = settlementSplitFor(settleTarget, "cash");');
    expect(page).toContain("formatNumberAr(creditSplit.excess)");
    expect(page).toContain("formatNumberAr(cashSplit.cash)");
  });

  it("an approved cash return says so when it is undone", () => {
    const page = read("src/app/(dashboard)/returns/page.tsx");
    // The reverse warning reads the mode the approval was recorded with.
    expect(page).toContain("const split = settlementSplitFor(record);");
    expect(page).toContain("record.settlementMode === \"cash\"");
  });

  it("undoing an approval restores whichever way it was settled", () => {
    // The reversal reads what actually happened: cash is counted from the
    // vouchers that exist, so a credit approval (no voucher) gives the whole
    // return back to the balance and a cash one gives back only the debt part.
    const route = read("src/app/api/returns/[id]/route.ts");
    expect(route).toContain("const debtRestore = existing.type === \"SALE_RETURN\" ? Math.max(0, existing.total - cashRefunded) : existing.total;");
  });

  it("purchase returns offer the supplier the same choice", () => {
    const page = read("src/app/(dashboard)/returns/page.tsx");
    expect(page).toContain('t("ui.settlementSupplierCredit")');
    expect(page).toContain('t("ui.settlementSupplierCash")');
    // The treasury is only asked for when cash is coming back.
    expect(page).toContain('settlement === "cash" && !approveTreasuryId');
    const route = read("src/app/api/returns/[id]/route.ts");
    expect(route).toContain("const purchaseSplit = returnSettlementSplit(");
    expect(route).toContain('if (settlement === "cash" && refundCash > 0)');
  });

  it("the guides explain both choices", () => {
    const guides = read("src/lib/guides-content.ts");
    expect(guides).toContain("رصيد دائن للعميل");
    expect(guides).toContain("استرداد نقدي من الخزينة");
    expect(guides).toContain("credit on the customer's account");
  });
});

describe("the dialog labels are words, not dictionary keys", () => {
  it("the return number uses the key that exists in both dictionaries", () => {
    const page = read("src/app/(dashboard)/returns/page.tsx");
    // The live screen showed «returns.returnNumber» to the accountant: the key
    // was never in the dictionaries. `returns.documentNumber` is «رقم المرتجع».
    expect(page).not.toContain('t("returns.returnNumber")');
    expect(page).toContain('t("returns.documentNumber")');
    const ar = JSON.parse(read("src/i18n/ar.json"));
    const en = JSON.parse(read("src/i18n/en.json"));
    expect(ar.returns.documentNumber).toBe("رقم المرتجع");
    expect(en.returns.documentNumber).toBeTruthy();
  });
});
