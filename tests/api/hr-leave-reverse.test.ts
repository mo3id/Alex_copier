import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const db: Record<string, any> = {
    leaveRequest: { findUnique: vi.fn(), delete: vi.fn() },
    employee: { update: vi.fn() },
    approvalLog: { create: vi.fn() },
    $transaction: vi.fn(),
  };
  db.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(db));
  return { db, actor: vi.fn() };
});

vi.mock("@/lib/auth-helpers", () => ({
  requirePageAccess: mocks.actor,
  requireAction: mocks.actor,
  requireAuth: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
vi.mock("@/lib/hr/hr-notifications", () => ({
  notifyLeaveRequested: vi.fn(),
  notifyLeaveReviewed: vi.fn(),
}));
vi.mock("@/lib/services/hr/company-scope", () => ({
  crossCompanyResponse: () => null,
  employeeNotInCompanyResponse: vi.fn(),
  findEmployeeForActor: vi.fn(),
  hrCompanyListFilter: vi.fn(),
}));

import { DELETE } from "@/app/api/hr/leaves/route";

const req = (id: string) =>
  new Request("http://localhost/api/hr/leaves", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id }),
  });

describe("DELETE /api/hr/leaves (T26)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.db.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(mocks.db));
    mocks.actor.mockResolvedValue({ id: "u1", role: "ADMIN" });
  });

  it("reverses an approved annual leave and returns the days", async () => {
    mocks.db.leaveRequest.findUnique.mockResolvedValue({
      id: "l1", status: "APPROVED", category: "ANNUAL", daysCount: 3, employeeId: "e1",
      Employee: { companyId: "c1" },
    });
    const res = await DELETE(req("l1"));
    expect(res.status).toBe(200);
    expect(mocks.db.employee.update).toHaveBeenCalledWith({
      where: { id: "e1" },
      data: { annualLeaveBalance: { increment: 3 } },
    });
    expect(mocks.db.leaveRequest.delete).toHaveBeenCalledWith({ where: { id: "l1" } });
    expect(mocks.db.approvalLog.create).toHaveBeenCalled();
  });

  it("deletes a pending leave without touching the balance", async () => {
    mocks.db.leaveRequest.findUnique.mockResolvedValue({
      id: "l2", status: "PENDING", category: "ANNUAL", daysCount: 2, employeeId: "e1",
      Employee: { companyId: "c1" },
    });
    const res = await DELETE(req("l2"));
    expect(res.status).toBe(200);
    expect(mocks.db.employee.update).not.toHaveBeenCalled();
  });

  it("deletes a rejected leave, which never touched a balance", async () => {
    // A reviewed request that was rejected could not be removed from the screen
    // at all. It holds no balance, so it is a plain delete.
    mocks.db.leaveRequest.findUnique.mockResolvedValue({
      id: "l3", status: "REJECTED", category: "ANNUAL", daysCount: 2, employeeId: "e1",
      Employee: { companyId: "c1" },
    });
    mocks.db.leaveRequest.delete = vi.fn().mockResolvedValue({ id: "l3" });
    const res = await DELETE(req("l3"));
    expect(res.status).toBe(200);
    expect(mocks.db.leaveRequest.delete).toHaveBeenCalledWith({ where: { id: "l3" } });
  });
});
