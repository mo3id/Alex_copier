import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

import { successMessage } from "@/lib/success-message";

/**
 * ت14, second round: the message has the right shape but the wrong content.
 *
 * The helper always said «تم حفظ/حذف + المستند + الرقم». Three screens then
 * called it without the part that matters:
 *   - saving a purchase invoice said «تم حفظ فاتورة شراء» with no PO number
 *   - deleting a sales order named a reference built out of the record id
 *     (SO-VGP7YPAO), while the confirm dialog named SO-2026-000045 — a wrong
 *     number is worse than none, because it looks like the document's number
 *   - deleting a customer or a supplier said «تم حذف عميل» with no name
 *
 * The call sites are read from the screens themselves, so the next screen that
 * forgets the number fails here instead of in the office.
 */

const read = (relative: string) => fs.readFileSync(path.join(process.cwd(), relative), "utf8");

const SALES = read("src/app/(dashboard)/sales/page.tsx");
const PURCHASES = read("src/app/(dashboard)/purchases/page.tsx");
const CUSTOMERS = read("src/app/(dashboard)/customers/page.tsx");
const SUPPLIERS = read("src/app/(dashboard)/suppliers/page.tsx");

/**
 * The call that carries a given success message. A call may be written on one
 * line or wrapped over several, so the whole block around it is returned.
 */
function messageBlock(source: string, action: string, entity: string): string {
  const lines = source.split("\n");
  const index = lines.findIndex((row) => row.includes(`action: "${action}"`) && row.includes(`entity: "${entity}"`));
  expect(index, `no ${action} message for ${entity}`).toBeGreaterThanOrEqual(0);
  return lines.slice(Math.max(0, index - 2), index + 6).join("\n");
}

describe("ت14 — a success message names the document", () => {
  it("says the number of the purchase invoice it just saved", () => {
    // The call picks its verb at runtime (saved or updated), so it is found by
    // the document it names rather than by the action literal.
    const lines = PURCHASES.split("\n");
    const index = lines.findIndex(
      (row, at) =>
        row.includes('entity: "فاتورة شراء"') &&
        lines.slice(Math.max(0, at - 2), at + 5).join("\n").includes('"updated" : "saved"'),
    );
    expect(index, "no save message for فاتورة شراء").toBeGreaterThanOrEqual(0);
    const block = lines.slice(index - 2, index + 6).join("\n");
    expect(block).toContain("reference:");
    expect(block).toContain("orderNumber");
  });

  it("deletes a purchase invoice by the number the dialog named", () => {
    const line = messageBlock(PURCHASES, "deleted", "فاتورة شراء");
    expect(line).toContain("reference: orderRef");
  });

  it("deletes a sales order by its invoice number, never by the record id", () => {
    const line = messageBlock(SALES, "deleted", "فاتورة بيع");
    expect(line).toContain("reference: ref");
    expect(line).not.toContain("displayOrderReference(");
  });

  it("names the customer it deleted", () => {
    expect(CUSTOMERS).toContain("reference: customer?.name");
  });

  it("names the supplier it deleted", () => {
    expect(SUPPLIERS).toContain("reference: record?.name");
  });

  it("still reads correctly with and without the reference", () => {
    expect(successMessage({ action: "saved", entity: "فاتورة شراء", reference: "PO-2026-000011" })).toBe(
      "تم حفظ فاتورة شراء PO-2026-000011",
    );
    expect(successMessage({ action: "deleted", entity: "طلب بيع", reference: "SO-2026-000045" })).toBe(
      "تم حذف طلب بيع SO-2026-000045",
    );
    expect(successMessage({ action: "deleted", entity: "عميل", reference: "أشرف نور" })).toBe(
      "تم حذف عميل أشرف نور",
    );
    // A record with no number still gets a clean sentence, never a dangling space.
    expect(successMessage({ action: "deleted", entity: "مورد", reference: "  " })).toBe("تم حذف مورد");
  });
});

/**
 * عيب C: the same rule on the treasury vouchers.
 *
 * Saving an إذن said «تم حفظ إذن استلام» with no number, because the message
 * read the state variable holding the PREVIOUS voucher — null on the first
 * save. It has to read the row the POST just returned.
 */
const WORKSPACE = read("src/components/treasury/TreasuryVoucherWorkspace.tsx");

describe("عيب C — the voucher message names the voucher it just saved", () => {
  it("takes the number from the saved row, not from the previous voucher in state", () => {
    const lines = WORKSPACE.split("\n");
    const index = lines.findIndex((row) => row.includes('entity: isReceipt ? "إذن استلام" : "إذن صرف"'));
    expect(index, "no save message for the treasury voucher").toBeGreaterThanOrEqual(0);
    const block = lines.slice(index - 4, index + 4).join("\n");
    expect(block).toContain("reference: savedVoucherNumber");
    expect(block).not.toContain("lastCreatedVoucher?.voucherNumber");
  });

  it("captures that number from the created transaction", () => {
    expect(WORKSPACE).toContain("const savedVoucherNumber = created?.voucherNumber ?? null;");
  });
});

/**
 * The print notes: the Arabic voucher showed «100.00 EGP» beside «100 ج.م»,
 * because the route passed the stored currency code while the sheet already
 * carries its own label per language.
 */
const VOUCHER_ROUTE = read("src/app/api/treasury/vouchers/[id]/print/route.ts");

describe("طباعة الإذن — العملة تتبع لغة الورقة", () => {
  it("never hands the sheet a currency for the default EGP", () => {
    expect(VOUCHER_ROUTE).not.toContain('currency: tx.currency ?? "EGP"');
    expect(VOUCHER_ROUTE).toContain('tx.currency !== "EGP"');
  });

  it("the sheet labels the amount itself, in the document's language", () => {
    const template = read("src/lib/voucher-print.ts");
    expect(template).toContain("${esc(input.currency ?? L.currency)}");
    expect(template).toContain('currency: "ج.م"');
    expect(template).toContain('copyNote: "نسخة من الإذن');
  });
});

/**
 * عيب C, third round: saving a supplier said «تم حفظ مورد» with no name.
 */
describe("عيب C — the supplier message names the supplier it just saved", () => {
  it("passes the saved name", () => {
    const block = messageBlock(SUPPLIERS, "saved", "مورد");
    expect(block).toContain("reference: savedName");
  });

  it("reads that name from the record the API returned", () => {
    expect(SUPPLIERS).toContain("const savedName = (data as { name?: string | null } | null)?.name ?? form.name.trim() ?? null;");
  });
});

/**
 * The whole screen tree, so the next save that forgets its name fails here
 * instead of in the office.
 */
describe("عيب C — no save message is left without a name", () => {
  const walk = (dir: string): string[] =>
    fs.readdirSync(path.join(process.cwd(), dir), { withFileTypes: true }).flatMap((entry) => {
      const relative = path.join(dir, entry.name);
      if (entry.isDirectory()) return walk(relative);
      return entry.name.endsWith(".tsx") ? [relative] : [];
    });

  it("every successMessage({ action: \"saved\" }) carries a reference", () => {
    const offenders: string[] = [];
    for (const file of [...walk("src/app"), ...walk("src/components")]) {
      const lines = read(file).split("\n");
      lines.forEach((row, at) => {
        if (!row.includes('action: "saved"')) return;
        const block = lines.slice(at, at + 6).join("\n");
        if (!block.includes("reference:")) offenders.push(`${file}:${at + 1}`);
      });
    }
    expect(offenders).toEqual([]);
  });
});
