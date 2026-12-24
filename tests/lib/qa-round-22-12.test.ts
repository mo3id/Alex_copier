import { describe, it, expect } from "vitest";
import { buildSupplierStatement } from "@/lib/supplier-statement";
import { parseCsvRecords, validateRecords } from "@/lib/import-schemas";
import { fieldLabel, formatAuditValue, actionLabel } from "@/lib/audit-readability";

/**
 * The defects of the 22/12 round, as the tests that keep them closed.
 */

describe("supplier statement carries the opening balance", () => {
  it("shows it as its own line and adds it to the balance", () => {
    const statement = buildSupplierStatement(
      "supplier-1",
      [
        {
          id: "po-1",
          supplierId: "supplier-1",
          status: "RECEIVED",
          total: 400,
          createdAt: "2026-12-20T10:00:00.000Z",
          orderDate: "2026-12-20",
          orderNumber: "PO-2026-000003",
        },
      ],
      [],
      "مورد علينا",
      [],
      "ar",
      // The books say the company owed him 500 before the first invoice.
      500,
    );

    const opening = statement.entries.find((entry) => entry.kind === "OPENING");
    expect(opening).toBeTruthy();
    expect(opening?.credit).toBe(500);
    expect(opening?.debit).toBe(0);
    // 500 opening + 400 invoice = 900, which is what the ledger's 2001 says.
    expect(statement.balance).toBe(900);
  });

  it("reads a negative opening balance as money the supplier owes us", () => {
    const statement = buildSupplierStatement("supplier-2", [], [], "مورد ليه", [], "ar", -300);
    const opening = statement.entries.find((entry) => entry.kind === "OPENING");
    expect(opening?.debit).toBe(300);
    expect(opening?.credit).toBe(0);
    expect(statement.balance).toBe(-300);
  });

  it("leaves the statement untouched when there is no opening balance", () => {
    const statement = buildSupplierStatement("supplier-3", [], [], "مورد", [], "ar", 0);
    expect(statement.entries.some((entry) => entry.kind === "OPENING")).toBe(false);
    expect(statement.balance).toBe(0);
  });
});

describe("import accepts a balance column and keeps its sign", () => {
  const customersCsv = [
    "الاسم,الهاتف,الشركات,إجمالي المديونية,المديونية المتبقية",
    "عميل مدين,01000000001,شركة القطاعي,1000,1000",
    "عميل دائن,01000000002,شركة القطاعي,-500,-500",
  ].join("\n");

  it("parses a negative customer balance instead of rejecting the row", () => {
    const parsed = parseCsvRecords(customersCsv, "customers");
    expect(parsed.errors).toHaveLength(0);
    const { valid, errors } = validateRecords("customers", parsed.records);
    expect(errors).toHaveLength(0);
    expect(valid).toHaveLength(2);
    expect(valid[0].remainingDebt).toBe(1000);
    expect(valid[1].remainingDebt).toBe(-500);
  });

  it("still refuses a balance cell that is not a number", () => {
    const csv = ["الاسم,الشركات,المديونية المتبقية", "عميل,شركة القطاعي,مش رقم"].join("\n");
    const parsed = parseCsvRecords(csv, "customers");
    const { valid, errors } = validateRecords("customers", parsed.records);
    expect(valid).toHaveLength(0);
    expect(errors[0].field).toBe("remainingDebt");
  });

  it("accepts the supplier balance column with its sign", () => {
    const csv = ["اسم المورد,الشركة التابعة,الرصيد المستحق", "مورد علينا,شركة القطاعي,800", "مورد ليه,شركة القطاعي,-300"].join("\n");
    const parsed = parseCsvRecords(csv, "suppliers");
    expect(parsed.errors).toHaveLength(0);
    const { valid, errors } = validateRecords("suppliers", parsed.records);
    expect(errors).toHaveLength(0);
    expect(valid[0].balance).toBe(800);
    expect(valid[1].balance).toBe(-300);
  });
});

describe("the change log says city, sku and brand in Arabic", () => {
  it("labels the fields that were still English", () => {
    expect(fieldLabel("city", "ar")).toBe("المدينة");
    expect(fieldLabel("sku", "ar")).toBe("كود الصنف");
    expect(fieldLabel("brand", "ar")).toBe("الماركة");
    // A label carries no Latin at all: the code is named in Arabic.
    expect(fieldLabel("egsCode", "ar")).toBe("كود الفاتورة الإلكترونية");
    expect(fieldLabel("gs1Code", "ar")).toBe("الباركود الدولي");
  });

  it("names a refused delete as a refusal, not as a delete", () => {
    expect(actionLabel("DELETE_REFUSED", "ar")).toBe("محاولة حذف مرفوضة");
    expect(formatAuditValue("city", "الإسكندرية", { locale: "ar" })).toBe("الإسكندرية");
  });
});
