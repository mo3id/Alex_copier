import { beforeEach, describe, expect, it, vi } from "vitest";
import { isIrreducibleRole, isRolesAdminRole, ROLES_ADMIN_ROLES } from "@/lib/permissions";

const { findManyMock, requirePageAccessMock, requireAuthMock } = vi.hoisted(() => ({
  findManyMock: vi.fn(),
  requirePageAccessMock: vi.fn(),
  requireAuthMock: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    machine: {
      findMany: findManyMock,
      count: vi.fn(),
    },
  },
}));

vi.mock("@/lib/auth-helpers", () => ({
  requirePageAccess: requirePageAccessMock,
  requireAuth: requireAuthMock,
  requireAction: vi.fn(),
}));

import { GET as getMachines } from "@/app/api/machines/route";

describe("QA Round 15 fixes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("Requirement 1: ACCOUNTANT has full irreducible access and roles admin access alongside GM / CM", () => {
    expect(ROLES_ADMIN_ROLES).toContain("ACCOUNTANT");
    expect(isRolesAdminRole("ACCOUNTANT")).toBe(true);
    expect(isIrreducibleRole("ACCOUNTANT")).toBe(true);
    expect(isIrreducibleRole("COMPANY_MANAGER")).toBe(true);
    expect(isIrreducibleRole("GENERAL_MANAGER")).toBe(true);
    expect(isRolesAdminRole("SALES")).toBe(false);
    expect(isRolesAdminRole("GENERAL_MANAGER")).toBe(true);
    expect(isRolesAdminRole("COMPANY_MANAGER")).toBe(true);
  });

  it("Bug 6: GET /api/machines light shape supports ?q= and ?limit= with minimal select", async () => {
    requirePageAccessMock.mockResolvedValue({
      id: "u1",
      role: "GENERAL_MANAGER",
      companyId: null,
    });
    findManyMock.mockResolvedValue([
      { id: "m1", serialNumber: "R1-001", model: "Ricoh MP 305", currentStatus: "WAREHOUSE" },
    ]);

    const res = await getMachines(
      new Request("http://localhost/api/machines?fields=id,serialNumber,model&q=R1&limit=10"),
    );

    expect(res.status).toBe(200);
    expect(findManyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        take: 10,
        select: {
          id: true,
          serialNumber: true,
          model: true,
          currentStatus: true,
          currentOwnerId: true,
        },
        where: expect.objectContaining({
          AND: expect.arrayContaining([
            expect.objectContaining({
              OR: [
                { serialNumber: { contains: "R1", mode: "insensitive" } },
                { model: { contains: "R1", mode: "insensitive" } },
              ],
            }),
          ]),
        }),
      }),
    );

    const json = await res.json();
    expect(json).toHaveLength(1);
    expect(json[0].serialNumber).toBe("R1-001");
  });
});
