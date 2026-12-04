import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  findUser: vi.fn(),
}));

vi.mock("@/auth", () => ({ auth: mocks.auth }));
vi.mock("@/lib/prisma", () => ({ prisma: { user: { findUnique: mocks.findUser } } }));
vi.mock("@/lib/permissions-server", () => ({
  resolvePermissions: vi.fn(async () => ({ pages: {}, actions: {} })),
  canViewPage: vi.fn(() => true),
  canPerformAction: vi.fn(() => true),
}));

import { requireAction, requireAnyPage, requirePageAccess } from "@/lib/auth-helpers";

describe("server-side sales employee restrictions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.auth.mockResolvedValue({ user: { id: "u1" } });
    mocks.findUser.mockImplementation(async () => ({
      id: "u1",
      isActive: true,
      role: "SALES_EMPLOYEE",
      roleId: "sales",
      companyId: "c1",
      companyAccess: [],
    }));
  });

  it.each(["treasury", "hrPayroll", "investors", "companies", "settings"] as const)(
    "denies %s even if the configurable permission matrix grants access",
    async (page) => {
      await expect(requirePageAccess(page)).resolves.toBeNull();
      await expect(requireAction(page, "view")).resolves.toBeNull();
    },
  );

  it("does not let an alternate-page guard bypass a blocked area", async () => {
    await expect(requireAnyPage("reports", "companies")).resolves.toBeNull();
  });

  it("keeps the intended company and customer pages available", async () => {
    await expect(requirePageAccess("customers")).resolves.toMatchObject({ role: "SALES_EMPLOYEE" });
  });

  it("keeps full access for managers and accountants", async () => {
    for (const role of ["GENERAL_MANAGER", "COMPANY_MANAGER", "ACCOUNTANT"]) {
      mocks.findUser.mockImplementationOnce(async () => ({
        id: "u1",
        isActive: true,
        role,
        roleId: role,
        companyId: "c1",
        companyAccess: [],
      }));
      await expect(requirePageAccess("treasury")).resolves.toMatchObject({ role });
    }
  });
});
