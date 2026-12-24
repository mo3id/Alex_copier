import { describe, expect, it } from "vitest";
import { ROLE_PERMISSIONS } from "@/lib/permissions";
import { companyScope, companyScopeFilter, reportCompanyIds } from "@/lib/company-scope";

/**
 * The acceptance check for the explicit scope: the accounts that are meant to
 * see the whole group must be *proven* to resolve to ALL, not assumed. A wrong
 * sentinel here blanks the accountant's screens the way the 19:38 white screen
 * did, and the change touches every list in the app.
 *
 * The role values below were read from the live user table (read-only):
 *   GENERAL_MANAGER  عمرو هجرس, مهندس رضا          — no company
 *   ACCOUNTANT       عمرو صابر                     — no company
 *   ACCOUNTANT       حاتم                          — granted company1..3
 *   COMPANY_MANAGER  شعبان محمد                    — company2
 *   WORKSHOP_MANAGER ناصر حجاج, احمد خالد          — company3
 *   SALES_EMPLOYEE   علاء صبحى                     — company1
 *   ENGINEER         nine accounts, no company     — scoped by assignment
 */
const REAL_ACCOUNTS = [
  { name: "عمرو هجرس", role: "GENERAL_MANAGER", companyId: null },
  { name: "مهندس رضا", role: "GENERAL_MANAGER", companyId: null },
  { name: "عمرو صابر", role: "ACCOUNTANT", companyId: null },
  { name: "حاتم", role: "ACCOUNTANT", companyId: null, companyAccessIds: ["company1", "company2", "company3"] },
  { name: "شعبان محمد", role: "COMPANY_MANAGER", companyId: "company2" },
  { name: "ناصر حجاج", role: "WORKSHOP_MANAGER", companyId: "company3" },
  { name: "احمد خالد", role: "WORKSHOP_MANAGER", companyId: "company3" },
  { name: "علاء صبحى", role: "SALES_EMPLOYEE", companyId: "company1" },
  { name: "كريم ناصر", role: "ENGINEER", companyId: null },
];

describe("the real group-level accounts resolve to ALL", () => {
  const groupLevel = REAL_ACCOUNTS.filter((a) => a.role === "GENERAL_MANAGER" || a.role === "ACCOUNTANT");

  it("finds the accounts it is meant to check", () => {
    expect(groupLevel.map((a) => a.name)).toEqual(["عمرو هجرس", "مهندس رضا", "عمرو صابر", "حاتم"]);
  });

  for (const account of groupLevel) {
    it(`${account.name} (${account.role}) sees every company`, () => {
      const actor = { id: account.name, role: account.role, companyId: account.companyId, companyAccessIds: account.companyAccessIds ?? [] };
      expect(companyScope(actor)).toEqual({ all: true, ids: null });
      expect(companyScopeFilter(actor)).toBeNull();
      expect(reportCompanyIds(actor)).toBeNull();
      // A group-level user may still narrow the screen to one company.
      expect(companyScope(actor, "company2")).toEqual({ all: false, ids: ["company2"] });
    });
  }

  for (const account of REAL_ACCOUNTS.filter((a) => a.companyId)) {
    it(`${account.name} (${account.role}) sees exactly ${account.companyId}`, () => {
      const actor = { id: account.name, role: account.role, companyId: account.companyId, companyAccessIds: [] };
      expect(companyScope(actor)).toEqual({ all: false, ids: [account.companyId] });
      expect(companyScopeFilter(actor, "company1")).toBe(account.companyId);
    });
  }
});

describe("no role silently falls into ALL", () => {
  const ALLOWED_ALL = new Set(["GENERAL_MANAGER", "ACCOUNTANT", "ENGINEER"]);

  for (const role of Object.keys(ROLE_PERMISSIONS)) {
    it(`${role} without a company is narrowed, unless it is group-level or assignment-scoped`, () => {
      const actor = { id: "u", role };
      const scope = companyScope(actor);
      if (ALLOWED_ALL.has(role)) {
        expect(scope).toEqual({ all: true, ids: null });
        return;
      }
      expect(scope).toEqual({ all: false, ids: [] });
      expect(companyScopeFilter(actor)).not.toBeNull();
    });
  }

  it("every role except the group-level and assignment-scoped ones is bound to its own company", () => {
    for (const role of Object.keys(ROLE_PERMISSIONS)) {
      if (ALLOWED_ALL.has(role)) continue;
      expect(companyScope({ id: "u", role, companyId: "company3" })).toEqual({ all: false, ids: ["company3"] });
    }
  });
});
