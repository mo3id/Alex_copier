import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  requireAuthMock,
  requirePageAccessMock,
  requireActionMock,
  requireSuperAdminMock,
  isRolesAdminRoleMock,
  prismaMock,
} = vi.hoisted(() => {
  const prisma = {
    user: { findMany: vi.fn(), findUnique: vi.fn(), count: vi.fn(), delete: vi.fn() },
    engineer: { findUnique: vi.fn() },
    session: { deleteMany: vi.fn() },
    notification: { deleteMany: vi.fn() },
    customer: { findMany: vi.fn(), count: vi.fn(), create: vi.fn() },
    product: { findMany: vi.fn() },
    warehouse: { findMany: vi.fn() },
    supplier: { findMany: vi.fn() },
    role: { findUnique: vi.fn() },
    // The user delete now names the money history that holds an account
    // before it touches the row, so these counts have to exist here too.
    treasuryTransaction: { count: vi.fn() },
    expense: { count: vi.fn() },
    settlement: { count: vi.fn() },
    employee: { findFirst: vi.fn() },
    // A delete leaves a row in the approvals log.
    auditLog: { create: vi.fn(async () => ({ id: "log1" })) },
    $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(prisma)),
  };
  return {
    requireAuthMock: vi.fn(),
    requirePageAccessMock: vi.fn(),
    requireActionMock: vi.fn(),
    requireSuperAdminMock: vi.fn(),
    isRolesAdminRoleMock: vi.fn(),
    prismaMock: prisma,
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: requireAuthMock,
  requirePageAccess: requirePageAccessMock,
  requireAction: requireActionMock,
  requireSuperAdmin: requireSuperAdminMock,
  isRolesAdminRole: isRolesAdminRoleMock,
}));

import { GET as getUsers } from "@/app/api/users/route";
import { DELETE as deleteUser } from "@/app/api/users/[id]/route";
import { GET as getCustomers } from "@/app/api/customers/route";
import { GET as getProducts } from "@/app/api/products/route";
import { GET as getWarehouses } from "@/app/api/warehouses/route";
import { GET as getSuppliers } from "@/app/api/suppliers/route";
import { GET as getTradeIns } from "@/app/api/trade-ins/route";
import { getRolePermissions, invalidatePermissionCache } from "@/lib/permissions-server";

describe("QA d4069de fixes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.user.findMany.mockResolvedValue([]);
    prismaMock.customer.findMany.mockResolvedValue([]);
    prismaMock.customer.count.mockResolvedValue(0);
    prismaMock.product.findMany.mockResolvedValue([]);
    prismaMock.warehouse.findMany.mockResolvedValue([]);
    prismaMock.supplier.findMany.mockResolvedValue([]);
    prismaMock.engineer.findUnique.mockResolvedValue(null);
    prismaMock.session.deleteMany.mockResolvedValue({ count: 0 });
    prismaMock.notification.deleteMany.mockResolvedValue({ count: 0 });
    prismaMock.role.findUnique.mockResolvedValue(null);
    prismaMock.treasuryTransaction.count.mockResolvedValue(0);
    prismaMock.expense.count.mockResolvedValue(0);
    prismaMock.settlement.count.mockResolvedValue(0);
    prismaMock.employee.findFirst.mockResolvedValue(null);
    // /api/users asks for its own matrix key now (the screen used to borrow
    // `settings`). A test that only stubs requireSuperAdmin still gets through.
    requirePageAccessMock.mockResolvedValue({ id: "cm_1", role: "ACCOUNTANT", companyId: null });
    invalidatePermissionCache();
  });

  it("Item 1: GET /api/users filters by companyId for company-scoped users and returns all for group-level roles", async () => {
    requireSuperAdminMock.mockResolvedValueOnce({ id: "cm_1", role: "COMPANY_MANAGER", companyId: "co_a" });
    const resScoped = await getUsers();
    expect(resScoped.status).toBe(200);
    expect(prismaMock.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { companyId: "co_a" },
      }),
    );

    vi.clearAllMocks();
    prismaMock.user.findMany.mockResolvedValue([]);
    requireSuperAdminMock.mockResolvedValueOnce({ id: "gm_1", role: "GENERAL_MANAGER", companyId: null });
    const resGm = await getUsers();
    expect(resGm.status).toBe(200);
    expect(prismaMock.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: undefined,
      }),
    );
  });

  it("Item 2: GET /api/customers no longer narrows the list by the reader's company", async () => {
    // Superseded by the client's decision of 21/12: customers are one shared list
    // across the group, so a company-scoped reader sees every customer and the
    // company lives on the movement instead.
    requirePageAccessMock.mockResolvedValueOnce({ id: "cm_1", role: "COMPANY_MANAGER", companyId: "co_a" });
    const res = await getCustomers(new Request("http://localhost/api/customers?light=1"));
    expect(res.status).toBe(200);
    const callArg = prismaMock.customer.findMany.mock.calls[0]?.[0];
    const serialized = JSON.stringify(callArg?.where ?? {});
    expect(serialized).not.toContain('"companyId":"co_a"');
    expect(serialized).not.toContain('"none"');
  });

  it("Item 4: DELETE /api/users/[id] allows deleting another GM when >1 active GM exists, and blocks the last active GM", async () => {
    isRolesAdminRoleMock.mockReturnValue(true);
    requireSuperAdminMock.mockResolvedValue({ id: "gm_1", role: "GENERAL_MANAGER", companyId: null });
    prismaMock.user.findUnique.mockResolvedValue({
      id: "gm_2",
      role: "GENERAL_MANAGER",
      isActive: true,
    });

    prismaMock.user.count.mockResolvedValueOnce(1);
    prismaMock.user.delete.mockResolvedValueOnce({ id: "gm_2" });
    const resAllow = await deleteUser(new Request("http://localhost/api/users/gm_2", { method: "DELETE" }), {
      params: Promise.resolve({ id: "gm_2" }),
    });
    expect(resAllow.status).toBe(200);

    prismaMock.user.count.mockResolvedValueOnce(0);
    const resBlock = await deleteUser(new Request("http://localhost/api/users/gm_2", { method: "DELETE" }), {
      params: Promise.resolve({ id: "gm_2" }),
    });
    expect(resBlock.status).toBe(409);
    const body = await resBlock.json();
    expect(body.code).toBe("LAST_GENERAL_MANAGER");
  });

  it("Item 5: getRolePermissions does not add page view from off-page actions", async () => {
    prismaMock.role.findUnique.mockResolvedValueOnce({
      id: "role_maint",
      key: "MAINTENANCE_MANAGER",
      isSystem: true,
      pages: [{ page: { key: "dashboard" } }],
      actionPermissions: [{ action: { key: "edit", page: { key: "treasury" } } }],
    });

    const perms = await getRolePermissions("role_maint");
    expect(perms?.pages.has("dashboard")).toBe(true);
    expect(perms?.pages.has("treasury")).toBe(false);
    expect(perms?.actions.has("treasury:edit")).toBe(true);
  });

  it("Item 7: GET /api/products, /api/warehouses, /api/suppliers, /api/trade-ins enforce companyScopeFilter", async () => {
    const cmUser = { id: "cm_1", role: "COMPANY_MANAGER", companyId: "co_a" };
    requirePageAccessMock.mockResolvedValue(cmUser);

    await getProducts(new Request("http://localhost/api/products"));
    expect(prismaMock.product.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ companyId: "co_a" }),
      }),
    );

    await getWarehouses(new Request("http://localhost/api/warehouses"));
    expect(prismaMock.warehouse.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ companyId: "co_a" }),
      }),
    );

    await getSuppliers(new Request("http://localhost/api/suppliers"));
    expect(prismaMock.supplier.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ companyId: "co_a" }),
      }),
    );

    await getTradeIns(new Request("http://localhost/api/trade-ins?companyId=co_b"));
    expect(prismaMock.product.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ isTradeIn: true, companyId: "co_a" }),
      }),
    );
  });
});
