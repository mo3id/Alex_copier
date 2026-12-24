import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Deleting a user used to answer «تعذر الحذف. السجل ما زال موجوداً» with no
 * reason, because the row is held by a foreign key (vouchers he created, an
 * expense he paid, a settlement he collected, an employee profile). The delete
 * now says which one, in Arabic, and points at suspending the account.
 */

const mocks = vi.hoisted(() => {
  const db = {
    user: { findUnique: vi.fn(), count: vi.fn().mockResolvedValue(0), delete: vi.fn() },
    treasuryTransaction: { count: vi.fn().mockResolvedValue(0) },
    expense: { count: vi.fn().mockResolvedValue(0) },
    settlement: { count: vi.fn().mockResolvedValue(0) },
    employee: { findFirst: vi.fn().mockResolvedValue(null) },
    engineer: { findUnique: vi.fn().mockResolvedValue(null), delete: vi.fn() },
    session: { deleteMany: vi.fn() },
    notification: { deleteMany: vi.fn() },
    serviceRequest: { count: vi.fn().mockResolvedValue(0), updateMany: vi.fn() },
    visit: { count: vi.fn().mockResolvedValue(0) },
    sparePartCustody: { count: vi.fn().mockResolvedValue(0) },
    engineerSalary: { count: vi.fn().mockResolvedValue(0) },
    warranty: { count: vi.fn().mockResolvedValue(0), updateMany: vi.fn() },
    $transaction: vi.fn(async (fn: (tx: unknown) => unknown) =>
      fn({
        engineer: { findUnique: vi.fn().mockResolvedValue(null), delete: vi.fn() },
        session: { deleteMany: vi.fn() },
        notification: { deleteMany: vi.fn() },
        user: { delete: vi.fn() },
        // The delete leaves a row in the approvals log; the fake needs the table.
        auditLog: { create: vi.fn().mockResolvedValue({ id: "log1" }) },
        serviceRequest: { updateMany: vi.fn() },
        settlement: { updateMany: vi.fn() },
        warranty: { updateMany: vi.fn() },
      }),
    ),
  };
  return { requireSuperAdmin: vi.fn(), db };
});

vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: vi.fn(),
  requireSuperAdmin: mocks.requireSuperAdmin,
}));
vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));

import { DELETE } from "@/app/api/users/[id]/route";

const callDelete = () =>
  DELETE(new Request("http://localhost/api/users/u2", { method: "DELETE" }), {
    params: Promise.resolve({ id: "u2" }),
  });

describe("DELETE /api/users/[id]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireSuperAdmin.mockResolvedValue({ id: "u1", role: "GENERAL_MANAGER" });
    mocks.db.user.findUnique.mockResolvedValue({
      id: "u2",
      name: "تيست 1 محاسب",
      role: "ACCOUNTANT",
      engineer: null,
    });
    mocks.db.treasuryTransaction.count.mockResolvedValue(0);
    mocks.db.expense.count.mockResolvedValue(0);
    mocks.db.settlement.count.mockResolvedValue(0);
    mocks.db.employee.findFirst.mockResolvedValue(null);
  });

  it("names the voucher that holds the account instead of a bare failure", async () => {
    mocks.db.treasuryTransaction.count.mockImplementation(async (args: { where: { createdBy?: string; postedBy?: string } }) =>
      args.where.createdBy === "u2" ? 1 : 0,
    );

    const res = await callDelete();
    const body = await res.json();

    expect(res.status).toBe(409);
    expect(body.code).toBe("USER_HAS_HISTORY");
    expect(body.error).toContain("1 سند خزينة أنشأها");
    expect(body.error).toContain("أوقف الحساب بدل حذفه");
    expect(body.blockers.createdVouchers).toBe(1);
    expect(mocks.db.$transaction).not.toHaveBeenCalled();
    // A voucher that was already deleted is not counted: the schema clears its
    // creator link, so it cannot hold the account.
    expect(mocks.db.treasuryTransaction.count).toHaveBeenCalledWith({
      where: { createdBy: "u2", isDeleted: false },
    });
  });

  it("deletes a user whose only vouchers are already deleted", async () => {
    mocks.db.treasuryTransaction.count.mockResolvedValue(0);

    const res = await callDelete();

    expect(res.status).toBe(200);
    expect(mocks.db.$transaction).toHaveBeenCalled();
  });

  it("names an employee profile when that is what holds it", async () => {
    mocks.db.employee.findFirst.mockResolvedValue({ id: "emp1", fullName: "محاسب تجريبي" });

    const res = await callDelete();
    const body = await res.json();

    expect(res.status).toBe(409);
    expect(body.error).toContain("ملف موظف مرتبط (محاسب تجريبي)");
  });

  it("still deletes a user with no history", async () => {
    const res = await callDelete();

    expect(res.status).toBe(200);
    expect(mocks.db.$transaction).toHaveBeenCalled();
  });
});
