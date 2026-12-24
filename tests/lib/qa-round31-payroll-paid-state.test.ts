import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import path from "path";

/**
 * A payroll sheet that was paid must not look payable.
 *
 * The sheet stays LOCKED after the money leaves — the status is the approval
 * step, not the payment — and the screen read its paid state from a flag. The
 * accountant saw «مقفل» and «مصروف: 0» next to a live «صرف» button while a
 * PAY voucher for the same amount sat in the treasury, and paying twice is the
 * worst thing that can happen to a salary run.
 *
 * The payout is now read from the vouchers themselves: the amount that really
 * left the box, the voucher number, the date, and a link to it. The pay button
 * disappears, and the server refuses a second payment on its own.
 */

const root = path.resolve(__dirname, "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
const api = read("src/app/api/hr/payroll/route.ts");
const page = read("src/app/(dashboard)/hr/payroll/page.tsx");
const service = read("src/lib/services/hr/payroll-service.ts");

describe("the list reports what the treasury says", () => {
  it("reads the payout vouchers, not a stored flag", () => {
    expect(api).toContain("payrollRunId: { in: runs.map((run) => run.id) },");
    expect(api).toContain('direction: "OUT",');
    expect(api).toContain("paidFromTreasury: paid,");
    expect(api).toContain("payoutVouchers: list.map((voucher) => ({");
  });

  it("the voucher keeps its number, amount and date", () => {
    expect(api).toContain("voucherNumber: voucher.voucherNumber,");
    expect(api).toContain("date: voucher.transactionDate,");
  });
});

describe("the screen cannot offer a second payment", () => {
  it("the pay button needs an unpaid sheet by both measures", () => {
    expect(page).toContain('{effectivePayrollStatus(r) === "LOCKED" && !r.disbursedAt && (r.paidFromTreasury ?? 0) <= 0 && (');
  });

  it("the paid pill carries the voucher, its amount and its date", () => {
    expect(page).toContain("{(r.disbursedAt || (r.paidFromTreasury ?? 0) > 0) && (");
    expect(page).toContain("r.payoutVouchers[0].voucherNumber");
    expect(page).toContain("r.payoutVouchers[0].amount");
  });

  it("a paid sheet offers the voucher instead of the pay button", () => {
    expect(page).toContain('t("ui.viewThePayoutVoucher")');
    expect(page).toContain('href="/treasury"');
  });

  it("the server refuses the second payment on its own", () => {
    expect(service).toContain('if (run.disbursedAt) {\n    throw new Error("تم صرف هذا الكشف مسبقاً");');
  });

  it("the voucher is linked to the run when it is posted", () => {
    expect(service).toContain("data: { payrollRunId: run.id },");
  });

  it("both languages carry the words", () => {
    const ar = JSON.parse(read("src/i18n/ar.json"));
    const en = JSON.parse(read("src/i18n/en.json"));
    expect(ar.ui.viewThePayoutVoucher).toBeTruthy();
    expect(en.ui.viewThePayoutVoucher).toBeTruthy();
  });
});
