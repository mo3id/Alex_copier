import { describe, expect, it } from "vitest";
import { successMessage } from "@/lib/success-message";

/**
 * ت14: success messages were inconsistent — some said «تم الحفظ بنجاح» with no
 * idea what was saved, others named the document. One shape now, and it always
 * says what happened and to which document.
 */
describe("successMessage", () => {
  it("names the document and its number in Arabic", () => {
    expect(successMessage({ action: "saved", entity: "فاتورة بيع", reference: "SO-2026-000044" })).toBe(
      "تم حفظ فاتورة بيع SO-2026-000044",
    );
    expect(successMessage({ action: "deleted", entity: "إذن استلام", reference: "RCV-2026-0002" })).toBe(
      "تم حذف إذن استلام RCV-2026-0002",
    );
    expect(successMessage({ action: "updated", entity: "عميل", reference: "أشرف نور" })).toBe(
      "تم تعديل عميل أشرف نور",
    );
  });

  it("still says what happened when the record has no number", () => {
    expect(successMessage({ action: "saved", entity: "عميل" })).toBe("تم حفظ عميل");
    expect(successMessage({ action: "saved", entity: "عميل", reference: "   " })).toBe("تم حفظ عميل");
  });

  it("speaks English on the English interface", () => {
    expect(successMessage({ action: "saved", entity: "sales order", reference: "SO-1", locale: "en" })).toBe(
      "Saved sales order SO-1",
    );
    expect(successMessage({ action: "deleted", entity: "sales order", locale: "en" })).toBe("Deleted sales order");
  });

  it("never leaves a double space when the reference is missing", () => {
    const message = successMessage({ action: "saved", entity: "فاتورة بيع" });
    expect(message.includes("  ")).toBe(false);
  });
});
