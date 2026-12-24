import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const page = readFileSync(join(process.cwd(), "src/app/(dashboard)/settlements/page.tsx"), "utf8");
const voucher = readFileSync(join(process.cwd(), "src/components/treasury/TreasuryVoucherWorkspace.tsx"), "utf8");

/**
 * What the settlement screen and the treasury voucher dialog must say, pinned
 * here because the numbers and the question are the whole point:
 *
 * - the screen matches the one-step flow (no "someone else verifies" rule), and
 *   the verify button that remains is named as the older-settlement step;
 * - a settlement whose amount differs from the system figure stops and shows the
 *   three numbers with the two choices, and sends the chosen resolution.
 */
describe("the settlement screen", () => {
  it("has no 'someone else must verify' rule", () => {
    expect(page).not.toContain("someoneElseMustVerifyA");
    expect(page).not.toContain("someoneElseVerifies");
  });

  it("names the remaining verify button as the older-settlement step", () => {
    expect(page).toContain("verifyAnOlderSettlement");
  });

  it("stops on a mismatch and keeps the three numbers", () => {
    expect(page).toContain("SETTLEMENT_AMOUNT_MISMATCH");
    expect(page).toContain("mismatch.expected");
    expect(page).toContain("mismatch.actual");
    expect(page).toContain("mismatch.difference");
  });

  it("closes the preview before the card opens, so nothing paints over it", () => {
    // Three fixed dialogs share z-50 on this page; the preview used to sit on top
    // of the card and swallow its clicks.
    expect(page).toContain('setImpactPreview(null);\n        setImpactError(null);\n        setImpactLoading(false);\n        setImpactBusy(false);');
    expect(page).toContain("z-[60]");
  });

  it("offers both choices and sends the chosen one", () => {
    expect(page).toContain('resolveMismatch("CREDIT_BALANCE")');
    expect(page).toContain('resolveMismatch("CASH_REFUND")');
    expect(page).toContain("differenceResolution: resolution");
  });
});

describe("the treasury voucher delete dialog", () => {
  it("names the amount, the treasury and the kind of voucher", () => {
    const dialog = readFileSync(
      join(process.cwd(), "src/components/treasury/VoucherDeleteDialog.tsx"),
      "utf8",
    );
    expect(dialog).toContain("deletingVoucherNamed");
    expect(dialog).toContain("voucher.amount");
    expect(dialog).toContain("voucher.treasuryName");
  });
});

describe("the treasury voucher confirmation", () => {
  it("names the amount, the treasury and the direction", () => {
    expect(voucher).toContain("confirmThisVoucher");
    expect(voucher).toContain("selectedFormTreasury?.name");
    expect(voucher).toContain("amountNum");
    expect(voucher).toContain('isReceipt ? t("ui.intoTheTreasury") : t("ui.outOfTheTreasury")');
  });
});
