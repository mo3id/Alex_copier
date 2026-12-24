import { describe, expect, it } from "vitest";
import { readFileSync, existsSync } from "fs";
import path from "path";
import { requiredPageForPath, isBlockedForRole, PUBLIC_AUTHENTICATED_ROUTES } from "@/lib/route-access";
import { ADMIN_ONLY_PAGES, ALL_PAGES, ROLE_PERMISSIONS, type Page } from "@/lib/permissions";

/**
 * Every screen the sidebar shows must be a page the matrix knows.
 *
 * Seven screens used to borrow another page's permission, so the roles matrix
 * could neither grant nor withhold them: users and the roles matrix borrowed
 * `settings`, the chart of accounts and the journal borrowed `companies`, the
 * two cash vouchers borrowed `treasury`, and error reports were hard-coded
 * admin-only. Nothing was open by URL — the route table and the API guards held
 * — but the accountant could not see or set who reaches them.
 */

const root = path.resolve(__dirname, "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
const sidebar = read("src/components/Sidebar.tsx");

const sidebarHrefs = [...sidebar.matchAll(/href: "([^"]+)"/g)].map((m) => m[1]);

describe("the sidebar and the route table agree", () => {
  it("finds the sidebar entries", () => {
    expect(sidebarHrefs.length).toBeGreaterThan(30);
  });

  it("every entry resolves to a page of its own", () => {
    const publicRoutes = PUBLIC_AUTHENTICATED_ROUTES as readonly string[];
    const orphans = sidebarHrefs.filter((href) => {
      if (publicRoutes.includes(href)) return false;
      const page = requiredPageForPath(href);
      // "ADMIN" was the escape hatch that kept a screen out of the matrix.
      return page === null || page === "ADMIN";
    });
    expect(orphans).toEqual([]);
  });

  it("no rule falls back to the ADMIN escape any more", () => {
    expect(read("src/lib/route-access.ts")).not.toContain('page: "ADMIN"');
  });
});

describe("the seven borrowed screens have keys of their own", () => {
  const NEW_PAGES: Page[] = ["users", "rolesPermissions", "errorReports", "chartOfAccounts", "journal", "cashReceipt", "cashPayment"];

  it("each one is a page the matrix can list", () => {
    for (const page of NEW_PAGES) {
      const registered = ALL_PAGES.includes(page) || ADMIN_ONLY_PAGES.includes(page);
      expect(registered, `${page} is not in ALL_PAGES or ADMIN_ONLY_PAGES`).toBe(true);
    }
  });

  it("the three admin screens stay with the three admin roles", () => {
    for (const page of ["users", "rolesPermissions", "errorReports"] as Page[]) {
      expect(ROLE_PERMISSIONS.GENERAL_MANAGER).toContain(page);
      expect(ROLE_PERMISSIONS.COMPANY_MANAGER).toContain(page);
      expect(ROLE_PERMISSIONS.ACCOUNTANT).toContain(page);
      // Nobody gains a screen they could not open before.
      for (const role of ["MAINTENANCE_MANAGER", "WORKSHOP_MANAGER", "ENGINEER", "SALES_EMPLOYEE", "HR_MANAGER", "EMPLOYEE"] as const) {
        expect(ROLE_PERMISSIONS[role], `${role} must not get ${page}`).not.toContain(page);
      }
    }
  });

  it("the four borrowed-by-everyone screens stay with every full-access role", () => {
    for (const page of ["chartOfAccounts", "journal", "cashReceipt", "cashPayment"] as Page[]) {
      expect(ALL_PAGES).toContain(page);
    }
  });

  it("the routes point at the new keys", () => {
    expect(requiredPageForPath("/users")).toBe("users");
    expect(requiredPageForPath("/settings/roles")).toBe("rolesPermissions");
    expect(requiredPageForPath("/error-reports")).toBe("errorReports");
    expect(requiredPageForPath("/accounts")).toBe("chartOfAccounts");
    expect(requiredPageForPath("/accounting/journal")).toBe("journal");
    expect(requiredPageForPath("/treasury/receipt")).toBe("cashReceipt");
    expect(requiredPageForPath("/treasury/payment")).toBe("cashPayment");
    // The treasury itself keeps its own page.
    expect(requiredPageForPath("/treasury")).toBe("treasury");
  });

  it("the API behind each screen asks for that same key", () => {
    expect(read("src/app/api/users/route.ts")).toContain('requirePageAccess("users")');
    expect(read("src/app/api/roles/route.ts")).toContain('requirePageAccess("rolesPermissions")');
    expect(read("src/app/api/roles/[id]/route.ts")).toContain('requirePageAccess("rolesPermissions")');
    expect(read("src/app/api/accounting/journal/route.ts")).toContain('requirePageAccess("journal")');
    expect(read("src/app/api/error-reports/route.ts")).toContain('requireAction("errorReports"');
    // The two cash vouchers are told apart by the voucher they post.
    const treasury = read("src/app/api/treasury/transactions/route.ts");
    expect(treasury).toContain('requireAction("cashReceipt", "add")');
    expect(treasury).toContain('requireAction("cashPayment", "add")');
    expect(treasury).toContain('const voucherPage = voucherType === "RECEIPT" ? "cashReceipt" : voucherType === "PAYMENT" ? "cashPayment" : "treasury";');
  });

  it("the migration carries the existing grants onto the new keys", () => {
    const file = "prisma/migrations/20261224130000_permission_pages_split/migration.sql";
    expect(existsSync(path.join(root, file))).toBe(true);
    const sql = read(file);
    for (const page of ["users", "rolesPermissions", "errorReports", "chartOfAccounts", "journal", "cashReceipt", "cashPayment"]) {
      expect(sql).toContain(`('${page}'`);
    }
    // Copying grants, not inventing them: the roles that had the borrowed page
    // keep the screen, and the three admin screens stay with the admin roles.
    expect(sql).toContain('JOIN "RolePage" rp ON rp."pageId" = src.id');
    expect(sql).toContain("r.key IN ('GENERAL_MANAGER', 'COMPANY_MANAGER', 'ACCOUNTANT')");
  });
});

describe("the treasury decision of 24/12 12:59", () => {
  const TREASURY = ["treasury", "cashReceipt", "cashPayment"] as Page[];

  it("maintenance and workshop managers lose the treasury and both cash vouchers", () => {
    for (const role of ["MAINTENANCE_MANAGER", "WORKSHOP_MANAGER"] as const) {
      for (const page of TREASURY) {
        expect(ROLE_PERMISSIONS[role], `${role} must not have ${page}`).not.toContain(page);
      }
    }
  });

  it("the accountant, the managers and the general manager keep it", () => {
    for (const role of ["GENERAL_MANAGER", "COMPANY_MANAGER", "ACCOUNTANT"] as const) {
      for (const page of TREASURY) {
        expect(ROLE_PERMISSIONS[role]).toContain(page);
      }
    }
  });

  it("they still get the cash reports, which are their only way to the numbers", () => {
    expect(requiredPageForPath("/reports/cash")).toBe("reports");
    for (const role of ["MAINTENANCE_MANAGER", "WORKSHOP_MANAGER"] as const) {
      expect(ROLE_PERMISSIONS[role]).toContain("reports");
    }
  });

  it("typing the URL by hand is refused by the middleware, not only by the matrix", () => {
    for (const role of ["MAINTENANCE_MANAGER", "WORKSHOP_MANAGER"]) {
      for (const url of ["/treasury", "/treasury/receipt", "/treasury/payment", "/treasury/statement"]) {
        expect(isBlockedForRole(role, url), `${role} ${url}`).toBe(true);
      }
      // The cash report stays open to them.
      expect(isBlockedForRole(role, "/reports/cash")).toBe(false);
    }
    // A role outside the decision is untouched.
    expect(isBlockedForRole("ACCOUNTANT", "/treasury")).toBe(false);
  });

  it("the migration removes the grants in the database too", () => {
    const sql = read("prisma/migrations/20261224130000_permission_pages_split/migration.sql");
    expect(sql).toContain("DELETE FROM \"RolePage\"");
    expect(sql).toContain("r.key IN ('MAINTENANCE_MANAGER', 'WORKSHOP_MANAGER')");
  });
});
