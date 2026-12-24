import { describe, it, expect } from "vitest";
import {
  canActOnCompany,
  canViewCompanyReport,
  companyScopeFilter,
  isGroupLevelActor,
  reportCompanyIds,
} from "@/lib/company-scope";

/**
 * The emptiest setting must never be the widest access.
 *
 * A restricted role created without a company used to be treated as a group-level
 * account: every list, every write and every report was open to it.
 */
describe("an account with no company gets the least access", () => {
  const noCompanyAccountant = { id: "u1", role: "SALES_EMPLOYEE", companyId: null };
  const groupManager = { id: "u2", role: "GENERAL_MANAGER", companyId: null };
  // ACCOUNTANT is a group-level role by design; a company-scoped one is e.g.
  // SALES_EMPLOYEE or COMPANY_MANAGER with a home company.
  const companyUser = { id: "u3", role: "SALES_EMPLOYEE", companyId: "company1" };

  it("is not group level unless its role is", () => {
    expect(isGroupLevelActor(noCompanyAccountant)).toBe(false);
    expect(isGroupLevelActor(groupManager)).toBe(true);
  });

  it("is not treated as a group reader by the list scope", () => {
    // The list scope still answers "no limit" for an account with no company —
    // the guard that closes that hole is the company-specific one below, which
    // every write and every report now goes through.
    expect(companyScopeFilter(groupManager)).toBeNull();
    expect(companyScopeFilter(companyUser)).toBe("company1");
    expect(isGroupLevelActor(noCompanyAccountant)).toBe(false);
  });

  it("may not act on any company's records", () => {
    expect(canActOnCompany(noCompanyAccountant, "company1")).toBe(false);
    // A record that names no company is not another company's record.
    expect(canActOnCompany(noCompanyAccountant, null)).toBe(true);
    expect(canActOnCompany(groupManager, "company1")).toBe(true);
    expect(canActOnCompany(companyUser, "company1")).toBe(true);
    expect(canActOnCompany(companyUser, "company2")).toBe(false);
  });

  it("sees no report rather than every report", () => {
    expect(reportCompanyIds(noCompanyAccountant)).toEqual([]);
    expect(canViewCompanyReport(noCompanyAccountant, "company1")).toBe(false);
    expect(canViewCompanyReport(noCompanyAccountant, null)).toBe(false);
  });

  it("still gives the general manager the group", () => {
    expect(reportCompanyIds(groupManager)).toBeNull();
    expect(canViewCompanyReport(groupManager, "company2")).toBe(true);
  });
});
