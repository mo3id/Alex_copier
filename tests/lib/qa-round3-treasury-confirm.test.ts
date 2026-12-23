import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * A collection bigger than the customer's debt asks first. The question is a
 * card with «إلغاء» and «تأكيد والمتابعة», and answering no must read as "not
 * posted", not as a red server error: the accountant was clicking the post
 * button more than once, the second click landed on the card's backdrop and
 * threw the question away, and what stayed on screen was the server's warning
 * as an error — which looked exactly like "the system refuses to register it".
 */
const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

describe("treasury voucher confirmation", () => {
  it("keeps the money question on screen unless it is answered", () => {
    const workspace = read("src/components/treasury/TreasuryVoucherWorkspace.tsx");
    expect(workspace).toContain("dismissOnBackdrop: false");
    // and it is the question the over-debt guard raises
    expect(workspace).toContain('data.code.endsWith("_CONFIRM_REQUIRED")');
    expect(workspace).toContain("confirmWarnings: true");
  });

  it("treats a declined confirmation as a cancellation, not a failure", () => {
    const workspace = read("src/components/treasury/TreasuryVoucherWorkspace.tsx");
    const declined = workspace.slice(workspace.indexOf("if (!ok) {"));
    const block = declined.slice(0, declined.indexOf("return;"));
    expect(block).toContain("thePostingWasCancelledNo");
    expect(block).not.toContain("data.error");
  });

  it("honours dismissOnBackdrop in the shared dialog", () => {
    const provider = read("src/components/UIProvider.tsx");
    expect(provider).toContain("dismissOnBackdrop?: boolean");
    expect(provider).toContain("if (options.dismissOnBackdrop !== false) settle(false);");
  });

  it("has the message in both languages", () => {
    for (const lang of ["ar", "en"]) {
      const messages = JSON.parse(read(`src/i18n/${lang}.json`)) as { ui: Record<string, string> };
      expect(messages.ui.thePostingWasCancelledNo, lang).toBeTruthy();
    }
  });
});
