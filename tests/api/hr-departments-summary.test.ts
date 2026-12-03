import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  prisma: { department: { findMany: vi.fn() }, employee: { count: vi.fn() } },
  requireAuth: vi.fn(),
  requirePageAccess: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: mocks.requireAuth,
  requirePageAccess: mocks.requirePageAccess,
}));

import { GET } from "@/app/api/hr/departments/route";

describe("GET /api/hr/departments summary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requirePageAccess.mockResolvedValue({ id: "gm1", role: "GENERAL_MANAGER" });
    mocks.prisma.department.findMany.mockResolvedValue([]);
    mocks.prisma.employee.count.mockResolvedValue(16);
  });

  it("returns the no-department employee count in the same company scope", async () => {
    const response = await GET(new Request("http://localhost/api/hr/departments"));
    const body = await response.json();

    expect(body.departments).toEqual([]);
    expect(body.noDepartmentCount).toBe(16);
    expect(mocks.prisma.employee.count).toHaveBeenCalledWith({ where: { departmentId: null } });
  });
});
