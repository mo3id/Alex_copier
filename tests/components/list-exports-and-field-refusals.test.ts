import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * كل قايمة ليها طريق للخارج، وكل رفض بيقول اسم الحقل.
 *
 * The payroll runs list is a table of money like every other list, and it was the
 * one with no Excel export: a sheet could only be printed or opened run by run.
 * And the service-request form answered «مطلوب» without naming the field, so the
 * reader had to hunt the form for the empty box.
 */

const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), "utf8");

describe("the payroll runs list exports to Excel", () => {
  it("the runs toolbar has an export of the whole list", () => {
    const page = read("src/app/(dashboard)/hr/payroll/page.tsx");
    expect(page).toContain("payroll-runs-");
    expect(page).toContain("getExport={() => ({");
  });
});

describe("a refusal on the service-request form names its field", () => {
  it("the create form says which field is missing", () => {
    const page = read("src/app/(dashboard)/service-requests/page.tsx");
    expect(page).toContain("arabicFieldError(");
    expect(page).toContain('label: t("serviceRequests.selectCustomer")');
    // The bare «مطلوب» was the same word for both fields.
    expect(page).not.toContain('toastError(t("common.required"))');
  });
});

describe("no form answers a bare «مطلوب»", () => {
  const forms = [
    "src/app/(dashboard)/contracts/page.tsx",
    "src/app/(dashboard)/suppliers/page.tsx",
    "src/app/(dashboard)/products/page.tsx",
    "src/app/(dashboard)/customers/page.tsx",
    "src/app/(dashboard)/service-requests/page.tsx",
  ];

  it("every form names the field it refuses", () => {
    for (const rel of forms) {
      expect(read(rel), rel).toContain("arabicFieldError(");
    }
  });

  it("the contract form names the company and the customer", () => {
    const page = read("src/app/(dashboard)/contracts/page.tsx");
    expect(page).toContain('label: t("common.company")');
    expect(page).toContain('label: t("contracts.selectCustomer")');
  });

  it("the inline row refusals name their own field", () => {
    const expenses = read("src/app/(dashboard)/expenses/page.tsx");
    expect(expenses).toContain('اختار «${t("ui.expenseCategory")}»');
    expect(expenses).toContain('اكتب «${t("common.description")}»');
    const suppliers = read("src/app/(dashboard)/suppliers/page.tsx");
    expect(suppliers).toContain('اكتب «${t("suppliers.name")}»');
  });
});

describe("a picker that could not load its list says so", () => {
  it("the searchable picker shows the failure and a retry", () => {
    const picker = read("src/components/SearchableSelect.tsx");
    expect(picker).toContain("remoteError");
    expect(picker).toContain('t("ui.couldNotLoadTheList")');
    expect(picker).toContain("setRemoteRetry");
  });

  it("a failed customer search is an error, not an empty list", () => {
    const sales = read("src/app/(dashboard)/sales/page.tsx");
    expect(sales).toContain('throw new Error("CUSTOMERS_UNAVAILABLE")');
  });
});

describe("a cancelled voucher can be closed out from the screen", () => {
  it("the delete action is not hidden on a reversal voucher", () => {
    const page = read("src/app/(dashboard)/treasury/page.tsx");
    const at = page.indexOf("{canDelete && !tx.isDeleted");
    expect(at).toBeGreaterThan(-1);
    const block = page.slice(at, at + 400);
    expect(block).not.toContain("!tx.reversedTransactionId");
  });
});

describe("the delete dialog says what cash comes back", () => {
  it("a cash invoice reverses its own total", () => {
    const sales = read("src/app/(dashboard)/sales/page.tsx");
    expect(sales).toContain('deleteTarget.paymentMethod === "CASH"');
    expect(sales).toContain("cashBack > 0.005");
  });
});

describe("the purchase delete dialog does not repeat itself", () => {
  it("shipping has its own sentence when nothing was paid for it", () => {
    const purchases = read("src/app/(dashboard)/purchases/page.tsx");
    expect(purchases).toContain('t("ui.noShippingWasPaidOnThisOrder")');
  });

  it("the guide says receiving the order is the purchase invoice", () => {
    const guides = read("src/lib/guides-content.ts");
    expect(guides).toContain("الاستلام = الفاتورة");
    expect(guides).toContain("مفيش شاشة اسمها «فاتورة شراء»");
  });
});
