import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * D13: the refused-archive message sends the accountant to «الأرصدة الافتتاحية»,
 * and that screen has no sidebar entry of its own — its only door is the button
 * on «دليل الحسابات». A door that is hidden, or that reads as one more outline
 * button among the toolbar, is the same as no door.
 */
const page = readFileSync("src/app/(dashboard)/accounts/page.tsx", "utf8");
const ar = JSON.parse(readFileSync("src/i18n/ar.json", "utf8"));
const en = JSON.parse(readFileSync("src/i18n/en.json", "utf8"));

describe("the way into the opening balances", () => {
  it("is a real button on the chart of accounts, with its own name", () => {
    expect(page).toContain('href="/accounts/opening-balances"');
    expect(page).toContain('t("ui.openingBalances")');
    // Not a plain outline in a row of buttons: it carries an icon and a colour.
    expect(page).toContain("<Scale size={15} />");
  });

  it("says what it is for, in both languages", () => {
    expect(ar.ui.openingBalances).toBe("الأرصدة الافتتاحية");
    expect(ar.ui.openingBalancesHint).toContain("ميزان المراجعة");
    expect(ar.ui.openingBalancesWhereToFindIt).toContain("الأرصدة الافتتاحية");
    expect(en.ui.openingBalances).toBe("Opening balances");
    expect(en.ui.openingBalancesHint).toContain("trial balance");
    expect(en.ui.openingBalancesWhereToFindIt).toContain("Opening balances");
  });

  it("is not hidden behind a permission or an empty state", () => {
    // The link sits in the toolbar that renders once a company is chosen; the
    // only condition above it is «اختر الشركة», not a role.
    const at = page.indexOf('href="/accounts/opening-balances"');
    const openTag = page.lastIndexOf("<Link", at);
    const before = page.slice(Math.max(0, openTag - 120), openTag);
    expect(before).not.toContain("canAdd &&");
    expect(before).not.toContain("missingStandard && (");
  });
});
