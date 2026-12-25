import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * الحفظ ما يسكتش.
 *
 * With the treasury at zero, an expense of 25 showed the preview, and «تأكيد
 * الحفظ» closed the preview and cleared the form with no request sent and
 * nothing said. A confirm button that does nothing and says nothing is worse
 * than a refusal, so the attempt is recorded and checked afterwards.
 */
const page = fs.readFileSync(path.join(process.cwd(), "src/app/(dashboard)/expenses/page.tsx"), "utf8");
const dialog = fs.readFileSync(path.join(process.cwd(), "src/components/ImpactPreviewDialog.tsx"), "utf8");

describe("the expense confirm", () => {
  it("records whether the save reached the server", () => {
    expect(page).toContain("const requestSentRef = useRef(false);");
    expect(page).toContain("requestSentRef.current = true;");
  });

  it("says what happened when nothing was sent, naming the treasury, its balance and the amount", () => {
    expect(page).toContain("if (requestSentRef.current) return;");
    expect(page).toContain('t("ui.nothingWasSentP1FromP2BalanceP3"');
    expect(page).toContain("p1: formatNumberAr(amount)");
    expect(page).toContain("p2: treasuryName");
  });
});

describe("the impact dialog", () => {
  it("does not say it could not work out the effect while showing the effect", () => {
    expect(dialog).toContain('preview ? t("ui.worthKnowingBeforeYouConfirm") : t("ui.couldNotPrepareTheEffect")');
  });

  it("titles a stopped save by what happened", () => {
    expect(dialog).toContain('t("ui.theSaveWasStoppedBeforeItStarted")');
  });
});
