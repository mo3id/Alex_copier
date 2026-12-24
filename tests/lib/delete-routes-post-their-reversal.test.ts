import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * A document that has posted entries must never be deleted without its reversal.
 *
 * This is the structural guard behind the orphan internal-sale entry: a delete
 * that removes the invoice and leaves its entry in the books. Any route that
 * deletes a sale order, purchase order, return or intercompany invoice has to
 * post the reversal in the same handler, and a new route that does not fails
 * here instead of in the books.
 */

const DOCUMENT_DELETES = [
  /\.salesOrder\.delete(?:Many)?\(/,
  /\.purchaseOrder\.delete(?:Many)?\(/,
  /\.returnTransaction\.delete(?:Many)?\(/,
  /\.interCompanyInvoice\.delete(?:Many)?\(/,
];

/**
 * The company reset is the one deliberate wipe: it deletes the journal itself in
 * the same transaction, so nothing it removes can be left orphaned in the books.
 * It is listed here by name so any other route that deletes a document without a
 * reversal still fails.
 */
const WHOLE_LEDGER_WIPES = ["src/app/api/companies/[id]/reset-transactions/route.ts"];

const REVERSAL_MARKERS = [
  "closeOutJournalEntries",
  "closeOutPurchaseJournal",
  "reverseInterCompanyTreasury",
  "reversePurchaseFromStock",
  "reversePurchasePayment",
  "reversePurchaseShipping",
  "reverseTreasuryTransaction",
];

function routeFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...routeFiles(full));
    else if (entry === "route.ts") out.push(full);
  }
  return out;
}

const files = routeFiles(join(process.cwd(), "src/app/api"));

describe("every delete route for a posted document posts its reversal", () => {
  const deleting = files.filter((file) => {
    const relative = file.replace(process.cwd() + "/", "");
    if (WHOLE_LEDGER_WIPES.includes(relative)) return false;
    const source = readFileSync(file, "utf8");
    return DOCUMENT_DELETES.some((pattern) => pattern.test(source));
  });

  it("the company reset refuses a company that has posted entries", () => {
    // It can only wipe a company whose books are empty, so it never has an entry
    // to reverse — and it says so instead of deleting the documents underneath one.
    const reset = readFileSync(
      join(process.cwd(), "src/app/api/companies/[id]/reset-transactions/route.ts"),
      "utf8",
    );
    expect(reset).toContain("COMPANY_HAS_JOURNAL_ENTRIES");
    expect(reset).not.toContain("journalEntry.deleteMany");
  });

  it("finds the document delete routes at all", () => {
    // If this drops to zero the scan is broken, not the app.
    expect(deleting.length).toBeGreaterThanOrEqual(3);
  });

  it.each(deleting.map((file) => [file.replace(process.cwd() + "/", ""), file] as const))(
    "%s posts a reversal",
    (_name, file) => {
      const source = readFileSync(file, "utf8");
      expect(REVERSAL_MARKERS.some((marker) => source.includes(marker))).toBe(true);
    },
  );
});
