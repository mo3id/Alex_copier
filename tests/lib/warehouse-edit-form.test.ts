import { describe, expect, it } from "vitest";
import { warehouseEditForm } from "@/lib/warehouse-form";

/**
 * Opening «تعديل» on a warehouse pre-filled the COMPANY name, so saving renamed
 * the warehouse to it. On a company's main warehouse that renames the store the
 * whole system posts to.
 */
describe("the warehouse edit form starts from the warehouse", () => {
  it("keeps the warehouse's own name", () => {
    expect(warehouseEditForm({ name: "تيست مستودع راوند", companyId: "company1", isMain: false })).toEqual({
      name: "تيست مستودع راوند",
      companyId: "company1",
      isMain: false,
    });
  });

  it("keeps the main flag it actually has", () => {
    expect(warehouseEditForm({ name: "مستودع الفرع", companyId: "company3", isMain: false }).isMain).toBe(false);
  });
});
