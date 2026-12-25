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
