import { describe, expect, it } from "vitest";
import {
  ALL_COMPANIES,
  NO_COMPANY_SCOPE,
  canActOnCompany,
  companyScope,
  companyScopeFilter,
  resolveCompanyId,
  resolveTreasuryListScope,
} from "@/lib/company-scope";

/**
 * `null` used to mean two things at once: "every company" for a group-level
 * reader, and "I could not work out this user's company" for a restricted role
 * with no company set. The second reading handed the emptiest setting the
 * widest access — a القطاعي-scoped user was shown every customer in the group.
 * The scope is now explicit, and the unknown case is the narrow one.
 */
describe("company scope", () => {
  it("gives a verified group-level role every company, or the one it asked for", () => {
    expect(companyScope({ id: "u", role: "GENERAL_MANAGER" })).toEqual({ all: true, ids: null });
    expect(companyScope({ id: "u", role: "ACCOUNTANT" }, "c2")).toEqual({ all: false, ids: ["c2"] });
    expect(companyScopeFilter({ id: "u", role: "GENERAL_MANAGER" })).toBeNull();
    expect(companyScopeFilter({ id: "u", role: "GENERAL_MANAGER" }, "c2")).toBe("c2");
  });

  it("locks a company-scoped role to its own company, whatever it asked for", () => {
    const sales = { id: "u", role: "SALES", companyId: "c1" };
    expect(companyScope(sales)).toEqual({ all: false, ids: ["c1"] });
    expect(companyScope(sales, "c2")).toEqual({ all: false, ids: ["c1"] });
    expect(companyScopeFilter(sales, "c2")).toBe("c1");
  });

  it("gives a company-scoped role with no company set NOTHING, not everything", () => {
    const unknown = { id: "u", role: "SALES" };
    expect(companyScope(unknown)).toEqual({ all: false, ids: [] });
    // The single-value form still answers a value that matches no row, so a
    // query that forgets the unknown case comes back empty.
    expect(companyScopeFilter(unknown)).toBe(NO_COMPANY_SCOPE);
    expect(companyScopeFilter(unknown)).not.toBeNull();
    expect(companyScopeFilter(unknown)).not.toBe(ALL_COMPANIES);
  });

  it("keeps the internal, role-less actor unscoped", () => {
    expect(companyScope({ id: "system" })).toEqual({ all: true, ids: null });
  });

  it("writes into no company when a scoped role has none", () => {
    // null, not the requested company: the route's own "choose a company"
    // refusal answers instead of the write landing in someone else's books.
    expect(resolveCompanyId({ id: "u", role: "SALES" }, "c2")).toBeNull();
    expect(resolveCompanyId({ id: "u", role: "SALES", companyId: "c1" }, "c2")).toBe("c1");
    expect(resolveCompanyId({ id: "u", role: "GENERAL_MANAGER" }, "c2")).toBe("c2");
  });

  it("lists no treasury for a scoped role with no company", () => {
    const scope = resolveTreasuryListScope({ id: "u", role: "SALES" });
    expect(scope.forbidden).toBe(false);
    expect(scope).toMatchObject({ companyIds: [] });
    expect(resolveTreasuryListScope({ id: "u", role: "GENERAL_MANAGER" })).toMatchObject({ companyIds: null });
  });

  it("still lets a scoped user act inside their own company and refuse another", () => {
    const sales = { id: "u", role: "SALES", companyId: "c1" };
    expect(canActOnCompany(sales, "c1")).toBe(true);
    expect(canActOnCompany(sales, "c2")).toBe(false);
  });
});
