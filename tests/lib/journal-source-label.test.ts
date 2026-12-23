import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

import { documentReference, referenceLabel, sourceText } from "@/lib/journal-source-label";

/**
 * عيب D: لوحة «تفاصيل القيد» وطباعتها كتبوا «المصدر: OPENING_BALANCE — company1».
 *
 * القيد الحقيقي في قاعدة البيانات اتسجل بالنوع OPENING_BALANCE ومرجعه id الشركة
 * («company1»)، فالخريطة كانت بتقع على الـenum الخام، والـid الداخلي كان بيتطبع
 * جنبه على ورقة المحاسب.
 */
describe("عيب D — المصدر بالعربي ومن غير id داخلي", () => {
  it("names the opening-balance entry the way the office names it", () => {
    expect(sourceText({ referenceType: "OPENING_BALANCE", referenceId: "company1" })).toBe("أرصدة افتتاحية");
  });

  it("keeps a real document number after the name", () => {
    expect(sourceText({ referenceType: "SALES_ORDER", referenceId: "SO-2026-000045" })).toBe(
      "فاتورة بيع — SO-2026-000045",
    );
    expect(sourceText({ referenceType: "PurchaseOrder", referenceId: "PO-2026-000012" })).toBe(
      "فاتورة شراء — PO-2026-000012",
    );
  });

  it("never prints a record id", () => {
    expect(documentReference("cmy0bvqy0000d08l2kl66h5zy")).toBeNull();
    expect(documentReference("bc2573ba-15d9-436f-87ba-f97fc47c9ca3")).toBeNull();
    expect(documentReference("company1")).toBeNull();
    expect(sourceText({ referenceType: "TREASURY_TX", referenceId: "cmy0bwt7q000l07jp35d6mtoi" })).toBe("حركة خزينة");
  });

  it("never falls back to the raw enum for a type it does not know", () => {
    expect(referenceLabel("SOME_NEW_TYPE")).toBe("قيد من النظام");
    expect(referenceLabel(null)).toBe("قيد يدوي");
  });

  it("covers every reference type the code writes", () => {
    // These are the values the API routes and lib/*-journal.ts write today.
    const written = [
      "OPENING_BALANCE",
      "OPENING_BALANCE_ADJUST",
      "OPENING_BALANCE_REVERSAL",
      "PurchaseOrder",
      "EXPENSE_VOUCHER",
      "TREASURY_TX",
      "WORKSHOP_TX",
      "WORKSHOP_HANDOVER",
      "EMPLOYEE_ADVANCE",
      "SALES_ORDER",
      "PAYROLL_RUN",
      "RETURN",
      "SETTLEMENT",
      "CUSTOMER_PAYMENT",
      "SUPPLIER_PAYMENT",
      "PRODUCT_OPENING_STOCK",
      "STOCK_ADJUSTMENT",
      "InterCompanyInvoice",
    ];
    for (const type of written) expect(referenceLabel(type), type).not.toBe("قيد من النظام");
  });
});

describe("عيب D — الشاشة بتستخدم نفس الدالة في اللوحة والطباعة", () => {
  const page = fs.readFileSync(
    path.join(process.cwd(), "src/app/(dashboard)/accounting/journal/page.tsx"),
    "utf8",
  );

  it("the printed meta row and the details panel both call sourceText", () => {
    expect(page.match(/sourceText\(detail\)/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
  });

  it("neither of them concatenates referenceId by hand", () => {
    expect(page).not.toContain("detail.referenceId ?");
    expect(page).not.toContain("detail.referenceId`");
  });
});
