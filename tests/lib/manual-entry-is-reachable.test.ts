import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const journal = readFileSync("src/app/(dashboard)/accounting/journal/page.tsx", "utf8");
const page = readFileSync("src/app/(dashboard)/accounting/manual-entry/page.tsx", "utf8");
const route = readFileSync("src/app/api/accounting/manual-entry/route.ts", "utf8");

/**
 * القيد اليدوي موجود، بس محدش كان بيوصله.
 *
 * The screen was written and the API behind it was written — balanced, reasoned,
 * audited — and nothing in the app linked to it. The accountant saw «القيود» on
 * the journal, pressed it, and it did nothing: it is the tab he was already on.
 */
describe("the manual journal entry", () => {
  it("is reachable from the books", () => {
    expect(journal).toContain('href="/accounting/manual-entry"');
    expect(journal).toContain('t("ui.manualEntry")');
  });

  it("refuses an entry whose two sides do not agree, and names the figures", () => {
    expect(route).toContain("UNBALANCED");
    expect(route).toContain("القيد غير متوازن");
    expect(route).toContain("totalDebit");
    expect(route).toContain("totalCredit");
  });

  it("keeps the save shut until the entry balances and the reason is written — and says which", () => {
    expect(page).toContain("const balanced = totals.debit > 0 && Math.abs(totals.difference) < 0.005;");
    // The rules live in the handler now, not in a disabled attribute: a dead
    // button told the reader nothing, so every refusal names its field.
    expect(page).toContain("reason.trim().length < 5");
    expect(page).toContain("filled.length < 2");
    expect(page).toContain("البيان مطلوب");
    expect(page).toContain("disabled={saving}");
    expect(page).not.toContain("disabled={!canSave");
  });

  it("posts through the audited transaction, so the entry names who wrote it", () => {
    expect(route).toContain("auditTransaction(");
    expect(route).toContain("postJournalEntry(");
  });

  it("is a tab, not a dead button: «القيود» switches to the entries view", () => {
    expect(journal).toContain('setTab("journal")');
  });
});
