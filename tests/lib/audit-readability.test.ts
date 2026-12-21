import { describe, expect, it } from "vitest";
import { describeAuditRow, entityLabel, actionLabel, formatAuditValue } from "@/lib/audit-readability";

describe("the change log reads as Arabic sentences, not a JSON dump", () => {
  it("names the action and the record in Arabic", () => {
    expect(actionLabel("APPROVE", "ar")).toBe("اعتمد");
    expect(actionLabel("REVERSE", "ar")).toBe("عكس");
    expect(actionLabel("LOCK", "ar")).toBe("قفل");
    expect(entityLabel("TreasuryTransaction", "ar")).toBe("سند خزينة");
    expect(entityLabel("SalesOrder", "ar")).toBe("فاتورة بيع");
  });

  it("turns an edit into «من ... إلى ...» with Arabic field names and money", () => {
    const changes = describeAuditRow(
      { action: "UPDATE", before: { salePrice: 100 }, after: { salePrice: 150 }, changedFields: ["salePrice"] },
      { locale: "ar" },
    );
    expect(changes).toHaveLength(1);
    expect(changes[0].label).toBe("سعر البيع");
    expect(changes[0].from).toBe("١٠٠ ج.م.");
    expect(changes[0].to).toBe("١٥٠ ج.م.");
    expect(changes[0].to).toContain("ج.م.");
  });

  it("writes an empty value as «فاضي» and resolves a known id to its name", () => {
    expect(formatAuditValue("notes", null, { locale: "ar" })).toBe("فاضي");
    expect(formatAuditValue("treasuryId", "cmxw8x0ui000o07l6xkiihqrx", { locale: "ar", names: { cmxw8x0ui000o07l6xkiihqrx: "خزينة تيست ١" } })).toBe("خزينة تيست ١");
    expect(formatAuditValue("status", "PENDING", { locale: "ar" })).toBe("منتظر");
    expect(formatAuditValue("isActive", true, { locale: "ar" })).toBe("نعم");
  });

  it("never shows a raw row id when no name is known", () => {
    expect(formatAuditValue("customerId", "cmxwukczm002i08la6jx7ml1i", { locale: "ar" })).toBe("سجل داخلي");
  });
});
