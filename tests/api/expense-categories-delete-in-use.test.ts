import { describe, it, expect, vi, beforeEach } from "vitest";

// 5.7: deleting an expense category that already carries vouchers used to
// succeed silently and leave those expenses with categoryId = null, so they
// dropped out of every report that groups by category. The delete is refused
// now, with a message that names the count and the total.

const mocks = vi.hoisted(() => ({
  prisma: {
    expenseCategory: { findUnique: vi.fn(), delete: vi.fn() },
    expense: { findMany: vi.fn() },
  },
  requireAuth: vi.fn(),
  requireAction: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: mocks.requireAuth,
  requireAction: mocks.requireAction,
}));

import { DELETE } from "@/app/api/expense-categories/[id]/route";

const accountant = { id: "u1", role: "ACCOUNTANT" };

function call(id = "cat_1") {
  return DELETE(new Request(`http://localhost/api/expense-categories/${id}`, { method: "DELETE" }), {
    params: Promise.resolve({ id }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAction.mockResolvedValue(accountant);
  mocks.requireAuth.mockResolvedValue(accountant);
  mocks.prisma.expenseCategory.findUnique.mockResolvedValue({ id: "cat_1", name: "مصروف تيست ١" });
  mocks.prisma.expenseCategory.delete.mockResolvedValue({ id: "cat_1" });
});

describe("DELETE /api/expense-categories/[id]", () => {
  it("refuses to delete a category that has expenses and reports count and total", async () => {
    mocks.prisma.expense.findMany.mockResolvedValue([{ amount: 250 }, { amount: 70 }, { amount: 80 }]);

    const res = await call();
    const body = await res.json();

    expect(res.status).toBe(409);
    expect(body.code).toBe("CATEGORY_IN_USE");
    expect(body.usage).toEqual({ count: 3, total: 400 });
    expect(body.error).toContain("مصروف تيست ١");
    expect(body.error).toContain("400");
    expect(mocks.prisma.expenseCategory.delete).not.toHaveBeenCalled();
  });

  it("deletes a category that no expense uses", async () => {
    mocks.prisma.expense.findMany.mockResolvedValue([]);

    const res = await call();

    expect(res.status).toBe(200);
    expect(mocks.prisma.expenseCategory.delete).toHaveBeenCalledWith({ where: { id: "cat_1" } });
  });

  it("still returns 404 for a missing category", async () => {
    mocks.prisma.expenseCategory.findUnique.mockResolvedValue(null);

    const res = await call("missing");

    expect(res.status).toBe(404);
    expect(mocks.prisma.expense.findMany).not.toHaveBeenCalled();
  });
});
