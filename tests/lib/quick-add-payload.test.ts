import { describe, expect, it } from "vitest";
import { buildQuickAddPayload } from "@/lib/quick-add-payload";

describe("quick add payload", () => {
  it("includes hidden company defaults in the create request", () => {
    expect(buildQuickAddPayload(
      [{ key: "name" }, { key: "companyId", type: "hidden" }],
      { name: "New customer", companyId: "company-a" },
    )).toEqual({ name: "New customer", companyId: "company-a" });
  });

  it("keeps the existing blank and numeric field conversions", () => {
    expect(buildQuickAddPayload(
      [{ key: "phone" }, { key: "creditLimit", type: "number" }],
      { phone: "", creditLimit: "250.5" },
    )).toEqual({ phone: null, creditLimit: 250.5 });
  });
});
