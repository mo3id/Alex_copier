import { describe, expect, it } from "vitest";
import {
  NO_COMPANY_TAB,
  balanceForCompanyTab,
  countCustomersByCompanyTab,
  customerCompanyIds,
  customersForCompany,
  isCustomerInCompanyTab,
  sumCustomerCompanyTabs,
} from "@/lib/customer-company-tabs";

const customers = [
  { id: "c1", remainingDebt: 100, ledgers: [{ companyId: "a", balance: 60 }, { companyId: "b", balance: 40 }] },
  { id: "c2", remainingDebt: -50, ledgers: [{ companyId: "a", balance: -50 }] },
  { id: "c3", remainingDebt: 25, ledgers: [] },
];

describe("customer company tabs", () => {
  it("reads deduplicated company ids from ledgers", () => {
    expect(customerCompanyIds({ ledgers: [{ companyId: "a", balance: 1 }, { companyId: "a", balance: 2 }, { companyId: null, balance: 3 }] })).toEqual(["a"]);
  });

  it("matches all, no-company and single-company tabs", () => {
    expect(isCustomerInCompanyTab(customers[0], "")).toBe(true);
    expect(isCustomerInCompanyTab(customers[2], NO_COMPANY_TAB)).toBe(true);
    expect(isCustomerInCompanyTab(customers[0], NO_COMPANY_TAB)).toBe(false);
    expect(isCustomerInCompanyTab(customers[0], "b")).toBe(true);
    expect(isCustomerInCompanyTab(customers[1], "b")).toBe(false);
  });

  it("filters sales customer options by company ledger", () => {
    expect(customersForCompany(customers, "a").map((customer) => customer.id)).toEqual(["c1", "c2"]);
    expect(customersForCompany(customers, "b").map((customer) => customer.id)).toEqual(["c1"]);
    expect(customersForCompany(customers, "missing")).toEqual([]);
  });

  it("uses the company ledger balance for a company tab and the global balance elsewhere", () => {
    expect(balanceForCompanyTab(customers[0], "")).toBe(100);
    expect(balanceForCompanyTab(customers[0], "a")).toBe(60);
    expect(balanceForCompanyTab(customers[0], "b")).toBe(40);
    expect(balanceForCompanyTab(customers[0], "c")).toBe(0);
    expect(balanceForCompanyTab(customers[2], NO_COMPANY_TAB)).toBe(25);
  });

  it("counts each tab with its own balance semantics", () => {
    const tabs = ["", "a", "b", NO_COMPANY_TAB];
    expect(countCustomersByCompanyTab(customers, tabs)).toEqual({ "": 3, a: 2, b: 1, [NO_COMPANY_TAB]: 1 });
    expect(
      countCustomersByCompanyTab(customers, tabs, (customer, tab) =>
        isCustomerInCompanyTab(customer, tab) && balanceForCompanyTab(customer, tab) > 0,
      ),
    ).toEqual({ "": 2, a: 1, b: 1, [NO_COMPANY_TAB]: 1 });
  });

  it("sums the displayed company tabs for the header count", () => {
    const tabs = ["", "a", "b", NO_COMPANY_TAB];
    const counts = countCustomersByCompanyTab(customers, tabs);
    expect(sumCustomerCompanyTabs(counts, tabs)).toBe(7);
  });
});
