import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * كل مستند فلوس بيعرض أثره قبل الحفظ.
 *
 * The tester found the treasury receipt posting straight away while an expense
 * opened the preview and then confirmed. An accountant who sees the effect on
 * one screen and not on the next assumes the second had nothing to warn about.
 */
function read(rel: string) {
  return fs.readFileSync(path.join(process.cwd(), rel), "utf8");
}

const screens: Array<[string, string, string]> = [
  ["treasury receipt / payment", "src/components/treasury/TreasuryVoucherWorkspace.tsx", "/api/treasury/transactions/preview"],
  ["expense", "src/app/(dashboard)/expenses/page.tsx", "/api/expenses/preview"],
  ["settlement", "src/app/(dashboard)/settlements/page.tsx", "/api/settlements/preview"],
  ["sale", "src/app/(dashboard)/sales/page.tsx", "/api/sales/preview"],
  ["purchase", "src/app/(dashboard)/purchases/page.tsx", "/api/purchases/preview"],
  ["return", "src/app/(dashboard)/returns/page.tsx", "/api/returns/preview"],
];

describe("the six money documents show their effect before they save", () => {
  for (const [name, file, endpoint] of screens) {
    it(`${name}: asks the preview endpoint`, () => {
      expect(read(file)).toContain(endpoint);
    });

    it(`${name}: shows the impact window and saves from its confirm`, () => {
      const source = read(file);
      expect(source).toContain("ImpactPreviewDialog");
      expect(source).toMatch(/onConfirm=\{\(\) =>/);
    });
  }

  it("the treasury voucher posts only after the preview is confirmed", () => {
    const source = read("src/components/treasury/TreasuryVoucherWorkspace.tsx");
    const submit = source.indexOf("const handleSubmit");
    const openImpact = source.indexOf("const openImpact");
    const submitPayload = source.indexOf("const submitPayload");
    // The form handler stops at the preview; the post lives in submitPayload,
    // which only the window's confirm button calls.
    expect(openImpact).toBeGreaterThan(submit);
    expect(submitPayload).toBeGreaterThan(openImpact);
    const formHandler = source.slice(submit, openImpact);
    expect(formHandler).toContain("await openImpact(payload)");
    expect(formHandler).not.toContain('"/api/treasury/transactions"');
    const postFn = source.slice(submitPayload, source.indexOf("const submitReverseVoucher"));
    expect(postFn).toContain('"/api/treasury/transactions"');
  });
});
