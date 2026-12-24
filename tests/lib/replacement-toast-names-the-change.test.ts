import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * A finished replacement used to say only that a product was recorded, so a
 * replacement with no product chosen read as if nothing had happened. The toast
 * now names the machine going out and the product (or the released contract).
 */
const modal = readFileSync(join(process.cwd(), "src/components/ReplaceMachineModal.tsx"), "utf8");
const ar = JSON.parse(readFileSync(join(process.cwd(), "src/i18n/ar.json"), "utf8")) as {
  replacement: Record<string, string>;
};

describe("the replacement success message", () => {
  it("names the machine that left the customer", () => {
    expect(modal).toContain('t("replacement.doneMachineOut")');
    expect(ar.replacement.doneMachineOut).toContain("{serial}");
  });

  it("names the replacement product when one was chosen", () => {
    expect(modal).toContain('t("replacement.doneProduct")');
    expect(ar.replacement.doneProduct).toContain("{product}");
  });

  it("says the contract was released when no replacement was chosen", () => {
    expect(modal).toContain('t("replacement.doneNoProduct")');
    expect(ar.replacement.doneNoProduct).toContain("العقد");
  });

  it("only claims a product when the server returned one", () => {
    expect(modal).toContain("r.productName");
  });
});
