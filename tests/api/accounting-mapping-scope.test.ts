import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAuth: vi.fn(),
  requirePageAccess: vi.fn(),
  requireAction: vi.fn(),
  prisma: {
    treasury: { findUnique: vi.fn(), update: vi.fn(), findMany: vi.fn() },
    expenseCategory: { findUnique: vi.fn(), update: vi.fn(), findMany: vi.fn() },
    account: { findFirst: vi.fn(), findMany: vi.fn() },
  },
}));

vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: mocks.requireAuth,
  requirePageAccess: mocks.requirePageAccess,
  requireAction: mocks.requireAction,
}));
vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));

import { PATCH } from "@/app/api/accounting/mapping/route";

function patchReq(body: object) {
  return new Request("http://localhost/api/accounting/mapping", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("PATCH /api/accounting/mapping — company scope", () => {
  const cmp1Manager = { id: "u1", role: "COMPANY_MANAGER", companyId: "cmp_1" };

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAction.mockResolvedValue(cmp1Manager);
  });

  it("returns 403 and does not update when editing a treasury belonging to another company", async () => {
    mocks.prisma.treasury.findUnique.mockResolvedValue({ companyId: "cmp_2" });

    const res = await PATCH(patchReq({ kind: "treasury", id: "tr_2", accountId: "acc_2" }));
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("CROSS_COMPANY_FORBIDDEN");
    expect(mocks.prisma.treasury.update).not.toHaveBeenCalled();
  });

  it("returns 403 and does not update when editing an expense category belonging to another company", async () => {
    mocks.prisma.expenseCategory.findUnique.mockResolvedValue({ companyId: "cmp_2" });

    const res = await PATCH(patchReq({ kind: "category", id: "cat_2", accountId: "acc_2" }));
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("CROSS_COMPANY_FORBIDDEN");
    expect(mocks.prisma.expenseCategory.update).not.toHaveBeenCalled();
  });

  it("allows editing a treasury and expense category belonging to the user's own company", async () => {
    mocks.prisma.treasury.findUnique.mockResolvedValue({ companyId: "cmp_1" });
    mocks.prisma.account.findFirst.mockResolvedValue({ id: "acc_1" });
    mocks.prisma.treasury.update.mockResolvedValue({ id: "tr_1", accountId: "acc_1" });

    const res1 = await PATCH(patchReq({ kind: "treasury", id: "tr_1", accountId: "acc_1" }));
    expect(res1.status).toBe(200);
    expect(mocks.prisma.treasury.update).toHaveBeenCalledWith({
      where: { id: "tr_1" },
      data: { accountId: "acc_1" },
    });

    mocks.prisma.expenseCategory.findUnique.mockResolvedValue({ companyId: "cmp_1" });
    mocks.prisma.expenseCategory.update.mockResolvedValue({ id: "cat_1", accountId: "acc_1" });

    const res2 = await PATCH(patchReq({ kind: "category", id: "cat_1", accountId: "acc_1" }));
    expect(res2.status).toBe(200);
    expect(mocks.prisma.expenseCategory.update).toHaveBeenCalledWith({
      where: { id: "cat_1" },
      data: { accountId: "acc_1" },
    });
  });
});
