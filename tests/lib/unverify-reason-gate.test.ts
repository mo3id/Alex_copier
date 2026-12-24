import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * زرار «إلغاء التحقق» مقفول لسبب، ومكتوب السبب.
 *
 * The confirm button looked enabled and did nothing until a reason was typed,
 * with nothing on screen saying a reason was required. It now locks itself and
 * says why, the same way the delete dialog does.
 */
const page = fs.readFileSync(path.join(process.cwd(), "src/app/(dashboard)/settlements/page.tsx"), "utf8");

describe("the unverify dialog", () => {
  it("locks the confirm button until the reason is long enough", () => {
    expect(page).toContain("const unverifyTooShort = unverifyReason.trim().length < 3;");
    expect(page).toMatch(/disabled=\{unverifyBusy \|\| unverifyTooShort\}/);
  });

  it("says why the button is locked, beside the button", () => {
    expect(page).toContain('{t("ui.theButtonStaysLockedUntil")}');
  });

  it("points the field at its hint and marks it invalid", () => {
    expect(page).toContain('aria-describedby={unverifyTooShort ? "unverify-reason-hint" : undefined}');
    expect(page).toContain("aria-invalid={unverifyTooShort}");
  });

  it("still refuses on the server side of the click", () => {
    // The gate on the button is not the only check: the handler refuses too.
    expect(page).toContain("if (unverifyReason.trim().length < 3) {");
  });
});
