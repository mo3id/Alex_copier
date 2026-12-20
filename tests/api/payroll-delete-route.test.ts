import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  prisma: {
    payrollRun: { findUnique: vi.fn(), delete: vi.fn() },
    payrollItem: { findMany: vi.fn(), deleteMany: vi.fn() },
    payrollItemComponent: { deleteMany: vi.fn() },
    employeeAdvanceSchedule: { count: vi.fn() },
    loanInstallment: { count: vi.fn() },
    employeeBonus: { count: vi.fn() },
    employeePenalty: { count: vi.fn() },
    auditLog: { create: vi.fn(async () => ({ id: "audit-1" })) },
    journalEntry: { findMany: vi.fn(async () => []), deleteMany: vi.fn(async () => ({ count: 0 })) },
    $transaction: vi.fn(),
  },
  requireAction: vi.fn(),
  requireAuth: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAction: mocks.requireAction,
  requireAuth: mocks.requireAuth,
}));

import { DELETE } from "@/app/api/hr/payroll/[id]/route";

const gm = { id: "gm_1", role: "GENERAL_MANAGER", companyId: "cmp_1" };

function call() {
  return DELETE(
    new Request("http://localhost/api/hr/payroll/run_1", { method: "DELETE" }),
    { params: Promise.resolve({ id: "run_1" }) },
  );
}

describe("DELETE /api/hr/payroll/[id]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAction.mockResolvedValue(gm);
    mocks.prisma.payrollRun.findUnique.mockResolvedValue({
      id: "run_1",
      status: "APPROVED",
      companyId: "cmp_1",
      journalEntryId: null,
      disbursedAt: null,
    });
    mocks.prisma.payrollItem.findMany.mockResolvedValue([{ id: "item_1" }]);
    mocks.prisma.employeeAdvanceSchedule.count.mockResolvedValue(0);
    mocks.prisma.loanInstallment.count.mockResolvedValue(0);
    mocks.prisma.employeeBonus.count.mockResolvedValue(0);
    mocks.prisma.employeePenalty.count.mockResolvedValue(0);
    mocks.prisma.$transaction.mockImplementation(async (cb: (tx: typeof mocks.prisma) => Promise<unknown>) => cb(mocks.prisma));
  });

  it("asks for a reason instead of refusing when a locked run is deleted", async () => {
    mocks.prisma.payrollRun.findUnique.mockResolvedValue({
      id: "run_1", status: "LOCKED", companyId: "cmp_1", journalEntryId: null, disbursedAt: null,
    });
    const res = await call();
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.code).toBe("CANCEL_REASON_REQUIRED");
    expect(body.canCancel).toBe(true);
  });

  it("asks for a reason instead of refusing when payroll items already applied", async () => {
    mocks.prisma.employeeBonus.count.mockResolvedValue(1);
    const res = await call();
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("CANCEL_REASON_REQUIRED");
  });

  it("asks for a reason when the run already posted a journal entry", async () => {
    mocks.prisma.payrollRun.findUnique.mockResolvedValue({
      id: "run_1", status: "APPROVED", companyId: "cmp_1", journalEntryId: "je_1", disbursedAt: null,
    });
    const res = await call();
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("CANCEL_REASON_REQUIRED");
  });

  it("deletes a clean draft run", async () => {
    mocks.prisma.payrollRun.findUnique.mockResolvedValue({
      id: "run_1", status: "DRAFT", companyId: "cmp_1", journalEntryId: null, disbursedAt: null,
    });
    const res = await call();
    expect(res.status).toBe(200);
    expect(mocks.prisma.payrollRun.delete).toHaveBeenCalledWith({ where: { id: "run_1" } });
  });
});
