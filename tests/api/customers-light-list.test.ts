import { describe, expect, it, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  prisma: { customer: { findMany: vi.fn() } },
  requireAuth: vi.fn(),
  requirePageAccess: vi.fn(),
  requireAction: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: mocks.requireAuth,
  requirePageAccess: mocks.requirePageAccess,
  requireAction: mocks.requireAction,
}));

import { GET } from "@/app/api/customers/route";

const actor = { id: "u1", role: "GENERAL_MANAGER" };

describe("customers list — light shape for dropdowns", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAuth.mockResolvedValue(actor);
    mocks.requirePageAccess.mockResolvedValue(actor);
    mocks.requireAction.mockResolvedValue(actor);
    mocks.prisma.customer.findMany.mockResolvedValue([{ id: "c1", name: "خالد" }]);
  });

  it("selects id, name, and ledger companyIds when fields=id,name", async () => {
    mocks.prisma.customer.findMany.mockResolvedValue([
      { id: "c1", name: "خالد", ledgers: [{ companyId: "cmp_1" }] },
    ]);
    const res = await GET(new Request("http://localhost/api/customers?fields=id,name"));
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual([{ id: "c1", name: "خالد", companyIds: ["cmp_1"] }]);
    expect(mocks.prisma.customer.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: { id: true, name: true, ledgers: { select: { companyId: true } } },
      }),
    );
  });
});
