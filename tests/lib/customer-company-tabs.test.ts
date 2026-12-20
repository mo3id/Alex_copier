import { describe, expect, it } from "vitest";

/**
 * The customer screen's company tabs counted only CustomerLedger rows, so a
 * customer with a company on the row and no movements yet landed in
 * «بدون شركة»: production showed القطاعي (٠) and بدون شركة (٢٬٤٩٤) while 2,472
 * of those customers were registered in شركة القطاعي.
 */

import {
  customerCompanyIds,
  customerCompanyTabWhere,
  isCustomerInCompanyTab,
  noCompanyTabWhere,
} from "@/lib/customer-company-tabs";

describe("which company a customer belongs to", () => {
  it("reads the company on the customer row", () => {
    expect(customerCompanyIds({ companyId: "company3" })).toEqual(["company3"]);
  });

  it("still reads the companies its movements were posted to", () => {
    expect(
      customerCompanyIds({ companyId: null, ledgers: [{ companyId: "company1", balance: 0 }] }),
    ).toEqual(["company1"]);
  });

  it("unions both without repeating a company", () => {
    expect(
      customerCompanyIds({
        companyId: "company3",
        ledgers: [
          { companyId: "company3", balance: 100 },
          { companyId: "company1", balance: 0 },
        ],
      }).sort(),
    ).toEqual(["company1", "company3"]);
  });

  it("puts a customer with a company in that tab, not in «بدون شركة»", () => {
    const customer = { companyId: "company3" };
    expect(isCustomerInCompanyTab(customer, "company3")).toBe(true);
    expect(isCustomerInCompanyTab(customer, "__no_company__")).toBe(false);
  });

  it("keeps a customer with neither a company nor movements in «بدون شركة»", () => {
    expect(isCustomerInCompanyTab({ companyId: null, ledgers: [] }, "__no_company__")).toBe(true);
  });
});

describe("the tab queries say the same thing", () => {
  it("counts a company tab by the row's company or by a movement for it", () => {
    expect(customerCompanyTabWhere("company3")).toEqual({
      OR: [{ companyId: "company3" }, { ledgers: { some: { companyId: "company3" } } }],
    });
  });

  it("counts «بدون شركة» as no company on the row and no movements", () => {
    expect(noCompanyTabWhere()).toEqual({ companyId: null, ledgers: { none: {} } });
  });
});
