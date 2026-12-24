import { describe, expect, it } from "vitest";
import { describeAuditRow, entityLabel, actionLabel, formatAuditValue, screenLabel } from "@/lib/audit-readability";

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
    // Arabic words, Latin digits: the change log follows the house number style.
    expect(changes[0].from).toBe("100 ج.م.");
    expect(changes[0].to).toBe("150 ج.م.");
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

  it("names the rows the payroll screens actually write, not the model names", () => {
    expect(entityLabel("PayrollItemComponent", "ar")).toBe("مكوّن بند راتب");
    expect(entityLabel("ApprovalLog", "ar")).toBe("سجل اعتماد");
    expect(entityLabel("DocumentSequence", "ar")).toBe("مسلسل المستندات");
    expect(entityLabel("LoanInstallment", "ar")).toBe("قسط قرض");
  });

  it("reads a technical column in Arabic instead of «journal Entry Id»", () => {
    const changes = describeAuditRow(
      {
        action: "UPDATE",
        before: { journalEntryId: null, lockedBy: "cmxw8x0ui000o07l6xkiihqrx" },
        after: { journalEntryId: "cmxwvclf1002608jq4vk9rb2a", lockedBy: "cmxw8x0ui000o07l6xkiihqrx" },
        changedFields: ["journalEntryId", "updatedAt"],
      },
      { locale: "ar" },
    );
    expect(changes).toHaveLength(1);
    expect(changes[0].label).toBe("قيد اليومية");
    expect(changes[0].from).toBe("فاضي");
  });

  it("hides the columns that carry no business meaning", () => {
    const changes = describeAuditRow(
      { action: "CREATE", before: {}, after: { id: "cmx1", createdAt: "2026-12-21T08:00:00Z", name: "تيست ١" }, changedFields: ["id", "createdAt", "name"] },
      { locale: "ar" },
    );
    expect(changes.map((change) => change.field)).toEqual(["name"]);
  });

  it("names the screen the way the menu names it", () => {
    expect(screenLabel("/hr/payroll", "ar")).toBe("كشوف الرواتب");
    expect(screenLabel("/treasury/receipt", "ar")).toBe("استلام نقدية");
    // QA round: a row with no screen is a system event, and a dash made the
    // reader ask what screen was missing. It says so now.
    expect(screenLabel(null, "ar")).toBe("النظام");
    expect(screenLabel("/", "ar")).toBe("لوحة التحكم");
  });
});
