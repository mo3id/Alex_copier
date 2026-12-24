import { describe, expect, it } from "vitest";
import { isBlockedForRole, requiredPageForPath } from "@/lib/route-access";

describe("route access matrix (T42)", () => {
  it("maps routes to pages, longest prefix first", () => {
    expect(requiredPageForPath("/inventory/settings")).toBe("inventorySettings");
    expect(requiredPageForPath("/inventory")).toBe("inventory");
    expect(requiredPageForPath("/workshop-daily")).toBe("workshopDaily");
    expect(requiredPageForPath("/hr/payroll")).toBe("hrPayroll");
    expect(requiredPageForPath("/settings/roles")).toBe("rolesPermissions");
    expect(requiredPageForPath("/guides")).toBeNull();
    expect(requiredPageForPath("/")).toBe("dashboard");
  });

  it("blocks sales employees from the five owner-decided pages", () => {
    for (const path of ["/treasury", "/hr/payroll", "/investors", "/companies", "/users", "/settings/roles"]) {
      expect(isBlockedForRole("SALES_EMPLOYEE", path)).toBe(true);
    }
    for (const path of ["/", "/sales", "/customers", "/contracts", "/machines"]) {
      expect(isBlockedForRole("SALES_EMPLOYEE", path)).toBe(false);
    }
  });

  it("never blocks managers or accountants here", () => {
    for (const role of ["GENERAL_MANAGER", "ACCOUNTANT", "COMPANY_MANAGER"]) {
      expect(isBlockedForRole(role, "/treasury")).toBe(false);
      expect(isBlockedForRole(role, "/users")).toBe(false);
    }
  });
});
