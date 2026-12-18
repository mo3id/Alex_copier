import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A company that still owns soft-deleted treasury vouchers used to be
 * undeletable: the refusal counted every row, so «18 حركات خزينة» blocked a
 * company that had only 7 live vouchers left after the sweep. A dead row
 * cannot be the reason a live record cannot be deleted.
 */

const mocks = vi.hoisted(() => {
  const counts = () => ({
    count: vi.fn().mockResolvedValue(0),
  });
  const db = {
    company: { findUnique: vi.fn(), delete: vi.fn() },
    user: counts(),
    product: counts(),
    warehouse: counts(),
    machine: counts(),
    customerLedger: { count: vi.fn().mockResolvedValue(0), deleteMany: vi.fn() },
    expense: counts(),
    salesOrder: counts(),
    purchaseOrder: counts(),
    treasuryTransaction: counts(),
    treasury: counts(),
    contract: counts(),
    returnTransaction: counts(),
    settlement: counts(),
    investor: counts(),
    userCompanyAccess: { deleteMany: vi.fn() },
    $transaction: vi.fn(async (fn: (tx: unknown) => unknown) =>
      fn({
        customerLedger: { deleteMany: vi.fn() },
        userCompanyAccess: { deleteMany: vi.fn() },
        company: { delete: vi.fn() },
      }),
    ),
  };
  return { requireAction: vi.fn(), db };
});

vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: vi.fn(),
  requireAction: mocks.requireAction,
}));
vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
vi.mock("@/lib/company-scope", () => ({
  canActOnCompany: vi.fn(() => true),
  canActInTreasuryCompany: vi.fn(() => true),
}));

import { DELETE } from "@/app/api/companies/[id]/route";

const callDelete = () =>
  DELETE(new Request("http://localhost/api/companies/c1", { method: "DELETE" }), {
    params: Promise.resolve({ id: "c1" }),
  });

describe("DELETE /api/companies/[id]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAction.mockResolvedValue({ id: "u1", role: "GENERAL_MANAGER" });
    mocks.db.company.findUnique.mockResolvedValue({ id: "c1", name: "تيست ١ - شركة حساب" });
    mocks.db.treasuryTransaction.count.mockResolvedValue(0);
    mocks.db.user.count.mockResolvedValue(0);
  });

  it("counts only live treasury vouchers", async () => {
    mocks.db.treasuryTransaction.count.mockResolvedValue(7);

    const res = await callDelete();

    expect(res.status).toBe(409);
    expect(mocks.db.treasuryTransaction.count).toHaveBeenCalledWith({
      where: { companyId: "c1", isDeleted: false },
    });
  });

  it("names what is attached and the way through", async () => {
    mocks.db.treasuryTransaction.count.mockResolvedValue(7);
    mocks.db.user.count.mockResolvedValue(1);

    const res = await callDelete();
    const body = await res.json();

    expect(res.status).toBe(409);
    expect(body.code).toBe("COMPANY_IN_USE");
    expect(body.error).toContain("حركات خزينة 7");
    expect(body.error).toContain("مستخدمين 1");
    expect(body.error).toContain("راجع السجلات المذكورة في شاشاتها");
    expect(body.blockers.treasuryTransactions).toBe(7);
  });

  it("counts directly assigned machines even when the machine has no product", async () => {
    mocks.db.machine.count.mockResolvedValueOnce(1);
    const res = await callDelete();
    const body = await res.json();
    expect(res.status).toBe(409);
    expect(body.blockers.machines).toBe(1);
    expect(mocks.db.machine.count).toHaveBeenCalledWith({ where: { OR: [
      { companyId: "c1" }, { companyId: null, product: { companyId: "c1" } },
    ] } });
    expect(mocks.db.$transaction).not.toHaveBeenCalled();
  });

  it("deletes a company whose vouchers are all gone", async () => {
    const res = await callDelete();

    expect(res.status).toBe(200);
    expect(mocks.db.$transaction).toHaveBeenCalled();
  });
});

// These routes cache their reference lists through next/cache. In a unit test
// the cache is a pass-through, so the route reads the mocked database exactly
// as it did before, and the invalidation is a no-op call.
vi.mock("next/cache", () => ({
  unstable_cache: (load: unknown) => load,
  revalidateTag: vi.fn(),
}));
