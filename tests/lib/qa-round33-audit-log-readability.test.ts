import { describe, expect, it } from "vitest";
import {
  actionLabel,
  auditRecordRef,
  describeAuditRow,
  entityLabel,
  screenLabel,
} from "@/lib/audit-readability";

/**
 * The QA round on the change log found rows an office reader could not use:
 * a delete with nothing to show, an entity that stayed in English, the
 * dashboard printed as a bare slash, and «الشركة» twice in one row.
 */
describe("a delete says what was deleted", () => {
  it("names the record from its own snapshot, because the row is gone", () => {
    // Nothing left to look up: the deleted customer no longer exists, and the
    // snapshot is the only copy of the name.
    expect(auditRecordRef({ before: { name: "شركة النور" }, after: null })).toBe("شركة النور");
    expect(auditRecordRef({ before: { invoiceNumber: "SO-2026-000064" }, after: null })).toBe("SO-2026-000064");
  });

  it("names a journal entry from the lines it kept", () => {
    const ref = auditRecordRef({
      before: { reason: "حذف فاتورة", entries: [{ entryNumber: "JE-2026-000412" }, { entryNumber: "JE-2026-000413" }] },
      after: null,
    });
    expect(ref).toBe("JE-2026-000412 (+1)");
  });

  it("names a bulk delete and how many records went with it", () => {
    const ref = auditRecordRef({
      before: { deletedRecords: [{ name: "بدل انتقال" }, { name: "بدل سكن" }, { name: "حافز" }] },
      after: null,
    });
    expect(ref).toBe("بدل انتقال (+2)");
  });

  it("falls back to the snapshot for a create", () => {
    expect(auditRecordRef({ before: null, after: { code: "EMP-014" } })).toBe("EMP-014");
  });

  it("says nothing when there is no snapshot at all", () => {
    expect(auditRecordRef({ before: null, after: null })).toBeNull();
  });
});

describe("the log speaks Arabic on every row it holds", () => {
  it("names the entities that used to print in English", () => {
    expect(entityLabel("Engineer", "ar")).toBe("مهندس");
    expect(entityLabel("JournalEntryItem", "ar")).toBe("بند قيد يومية");
    expect(entityLabel("SparePartCompatibility", "ar")).toBe("توافق قطع غيار");
    expect(entityLabel("LOGIN_IP", "ar")).toBe("دخول بعنوان شبكة");
    for (const entity of ["Engineer", "JournalEntryItem", "SparePartCompatibility", "LOGIN_IP"]) {
      expect(entityLabel(entity, "ar")).not.toBe(entity);
    }
  });

  it("names a restore as an action", () => {
    expect(actionLabel("RESTORE", "ar")).toBe("استرجع");
  });

  it("names the dashboard instead of printing a slash", () => {
    expect(screenLabel("/", "ar")).toBe("لوحة التحكم");
    expect(screenLabel("/", "en")).toBe("Dashboard");
  });

  it("calls a row with no screen a system event, not a dash", () => {
    expect(screenLabel(null, "ar")).toBe("النظام");
    expect(screenLabel("", "ar")).toBe("النظام");
  });

  it("still names a real screen from its path", () => {
    expect(screenLabel("/sales/new", "ar")).toBe("المبيعات");
  });
});

describe("one row says each thing once", () => {
  it("prints a shared field label once", () => {
    const changes = describeAuditRow(
      {
        action: "UPDATE",
        before: { companyId: "cmx1111111111", company: { name: "شركة أ" } },
        after: { companyId: "cmx2222222222", company: { name: "شركة ب" } },
        changedFields: ["companyId", "company"],
      },
      { locale: "ar" },
    );
    const labels = changes.map((change) => change.label);
    expect(new Set(labels).size).toBe(labels.length);
  });
});

describe("a bulk delete keeps what it removed", () => {
  it("reads the removed records as a sentence", () => {
    const changes = describeAuditRow(
      {
        action: "DELETE",
        before: { deletedRecords: [{ name: "بدل انتقال", amount: 500 }, { name: "بدل سكن", amount: 750 }] },
        after: null,
      },
      { locale: "ar" },
    );
    expect(changes).toHaveLength(1);
    expect(changes[0].label).toBe("السجلات المحذوفة");
    expect(changes[0].from).toContain("بدل انتقال");
    expect(changes[0].from).toContain("بدل سكن");
  });
});
