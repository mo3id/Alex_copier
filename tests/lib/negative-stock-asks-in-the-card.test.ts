import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const dialog = readFileSync("src/components/ImpactPreviewDialog.tsx", "utf8");
const sales = readFileSync("src/app/(dashboard)/sales/page.tsx", "utf8");
const workshop = readFileSync("src/app/(dashboard)/workshop-daily/page.tsx", "utf8");

/**
 * السؤال في الكارت اللي قدامه، مش في حوار فوقه.
 *
 * The preview answers a short sale with 409 NEGATIVE_STOCK_CONFIRM_REQUIRED. The
 * screen asked its question in a second dialog over the preview card, and when
 * that question did not reach the screen the card stayed on «بنحسب…» for ever
 * with a confirm button that could never be pressed: no request, no message.
 *
 * The shortfall is now drawn inside the preview card, with its own two answers.
 */
describe("a sale the shelf cannot cover", () => {
  it("asks inside the preview card, with the item, the wanted and the available", () => {
    expect(dialog).toContain("shortfalls?:");
    expect(dialog).toContain('t("sales.negativeStockLine"');
    expect(dialog).toContain("line.requested");
    expect(dialog).toContain("line.available");
  });

  it("offers «البيع بالسالب» and «إلغاء», and will not save until one is chosen", () => {
    expect(dialog).toContain("onConfirmNegative");
    expect(dialog).toContain('t("sales.negativeStockContinue")');
    expect(dialog).toContain("disabled={busy || loading || blocked || !preview || short.length > 0}");
  });

  it("shows the server's own words for a refusal that has no line to list", () => {
    expect(sales).toContain("apiErrorMessage(previewData as { code?: string; error?: string }, t)");
  });

  it("never leaves the card loading: the spinner is cleared in the same path", () => {
    expect(sales).toContain("setImpactShortfalls(shortfalls);");
    expect(sales).toContain("} finally {\n        setImpactLoading(false);");
  });
});

/**
 * «إضافة حركة» كان بيرجع صامت.
 *
 * The refusal was written at the top of a form taller than the phone screen, so
 * the person pressing Save at the bottom saw nothing. Every stop now speaks
 * twice: the banner and a toast.
 */
describe("a workshop movement that cannot be saved", () => {
  it("says why, where the reader is looking", () => {
    expect(workshop).toContain("const refuse = (message: string) => {");
    expect(workshop).toContain("setFormError(message);");
    expect(workshop).toContain("toastError(message);");
    expect(workshop).toContain('refuse(t("ui.p1Question", { p1: t("workshopDaily.amount") }));');
    expect(workshop).toContain('refuse(t("workshopDaily.reasonRequired"));');
    expect(workshop).toContain('refuse(t("workshopDaily.revenueTypeRequired"));');
    expect(workshop).toContain('refuse(t("workshopDaily.customerRequired"));');
  });
});
