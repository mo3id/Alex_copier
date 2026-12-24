import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  db: {
    role: { findMany: vi.fn().mockResolvedValue([]), findUnique: vi.fn().mockResolvedValue({ id: "r1", key: "CUSTOM", name: "Custom", description: null, isSystem: false, pages: [], actionPermissions: [], _count: { users: 0 } }) },
    page: { findMany: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(1) },
    action: { count: vi.fn().mockResolvedValue(1) },
    user: { findMany: vi.fn().mockResolvedValue([]), findUnique: vi.fn() },
  },
}));

vi.mock("@/auth", () => ({ auth: mocks.auth }));
vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
const permsMock = vi.hoisted(() => ({ getUserPermissions: vi.fn(), resolvePermissions: vi.fn() }));
vi.mock("@/lib/permissions-server", () => ({
  getUserPermissions: permsMock.getUserPermissions,
  // requirePageAccess resolves the role's permissions before checking a page.
  resolvePermissions: permsMock.resolvePermissions,
  // The real checks: the three admin roles are irreducible, so they pass.
  canViewPage: (perms: { roleKey?: string } | null) =>
    !!perms && ["GENERAL_MANAGER", "ACCOUNTANT", "COMPANY_MANAGER"].includes(String(perms.roleKey)),
  canPerformAction: () => true,
  invalidatePermissionCache: vi.fn(),
}));

import { GET as GET_ROLES } from "@/app/api/roles/route";
import { PATCH as PATCH_ROLE, DELETE as DELETE_ROLE } from "@/app/api/roles/[id]/route";
import { GET as GET_ROLE_PERMS, PUT as PUT_ROLE_PERMS } from "@/app/api/roles/[id]/permissions/route";
import { GET as GET_COMPANY_ACCESS, PUT as PUT_COMPANY_ACCESS } from "@/app/api/roles/company-access/route";
import { GET as GET_USERS, POST as POST_USERS } from "@/app/api/users/route";
import { PUT as PUT_USER, DELETE as DELETE_USER } from "@/app/api/users/[id]/route";

function mockSession(role: string) {
  mocks.auth.mockResolvedValue({
    user: { id: `user-${role}`, name: role, role, companyId: "c1" },
  });
  // Users and the roles matrix ask for their own matrix key now. The three
  // admin roles are irreducible, so a resolved permission set lets them in.
  const perms = {
    roleId: "r1", roleKey: role, roleName: role, isSystem: true,
    pages: new Set(), actions: new Set(), fromDatabase: true,
  };
  permsMock.getUserPermissions.mockResolvedValue(perms);
  permsMock.resolvePermissions.mockResolvedValue(perms);
  mocks.db.user.findUnique.mockResolvedValue({
    id: `user-${role}`,
    isActive: true,
    role,
    roleId: null,
    companyId: "c1",
    companyAccess: [],
  });
}

describe("T1 (BUG-01): Roles and Users admin access restricted to GM, CM, and Accountant", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each(["GENERAL_MANAGER", "COMPANY_MANAGER", "ACCOUNTANT"])(
    "allows %s to read roles and users",
    async (role) => {
      mockSession(role);
      const rolesRes = await GET_ROLES();
      expect(rolesRes.status).toBe(200);

      const usersRes = await GET_USERS();
      expect(usersRes.status).toBe(200);

      const permsRes = await GET_ROLE_PERMS(new Request("http://localhost/api/roles/r1/permissions"), {
        params: Promise.resolve({ id: "r1" }),
      });
      expect(permsRes.status).toBe(200);
    },
  );

  it.each(["HR_MANAGER", "MAINTENANCE_MANAGER", "WORKSHOP_MANAGER", "ENGINEER", "SALES_EMPLOYEE"])(
    "returns 403 for %s on every roles, permissions, and users API route",
    async (role) => {
      mockSession(role);

      expect((await GET_ROLES()).status).toBe(403);
      expect(
        (
          await PATCH_ROLE(new Request("http://localhost/api/roles/r1", { method: "PATCH", body: "{}" }), {
            params: Promise.resolve({ id: "r1" }),
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await DELETE_ROLE(new Request("http://localhost/api/roles/r1", { method: "DELETE" }), {
            params: Promise.resolve({ id: "r1" }),
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await GET_ROLE_PERMS(new Request("http://localhost/api/roles/r1/permissions"), {
            params: Promise.resolve({ id: "r1" }),
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await PUT_ROLE_PERMS(
            new Request("http://localhost/api/roles/r1/permissions", { method: "PUT", body: "{}" }),
            { params: Promise.resolve({ id: "r1" }) },
          )
        ).status,
      ).toBe(403);
      expect((await GET_COMPANY_ACCESS(new Request("http://localhost/api/roles/company-access"))).status).toBe(403);
      expect(
        (
          await PUT_COMPANY_ACCESS(
            new Request("http://localhost/api/roles/company-access", { method: "PUT", body: "{}" }),
          )
        ).status,
      ).toBe(403);
      expect((await GET_USERS()).status).toBe(403);
      expect(
        (await POST_USERS(new Request("http://localhost/api/users", { method: "POST", body: "{}" }))).status,
      ).toBe(403);
      expect(
        (
          await PUT_USER(new Request("http://localhost/api/users/u1", { method: "PUT", body: "{}" }), {
            params: Promise.resolve({ id: "u1" }),
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await DELETE_USER(new Request("http://localhost/api/users/u1", { method: "DELETE" }), {
            params: Promise.resolve({ id: "u1" }),
          })
        ).status,
      ).toBe(403);
    },
  );
});
