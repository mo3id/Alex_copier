import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  period: { id: "p1" },
  runFindUnique: vi.fn(),
  runFindMany: vi.fn(),
  empFindMany: vi.fn(),
  runCreate: vi.fn(),
}));

vi.mock("@/lib/services/hr/hr-settings-service", () => ({
  DEFAULT_TAX_BRACKETS: [],
  validatePayrollAccountMapping: vi.fn(),
  getCompanyHrSettings: vi.fn(async () => ({
    standardWorkingDays: 30, dailyWorkingHours: 8, overtimeWeekdayRate: 1.5,
    absenceDeductionMultiplier: 1, lateGraceMinutes: 0, taxEnabled: false, taxPersonalExemption: 0,
  })),
}));

vi.mock("@/lib/prisma", () => {
  const empty = vi.fn(async () => []);
  const tx = {
    payrollItemComponent: { deleteMany: vi.fn(), createMany: vi.fn() },
    payrollItem: { deleteMany: vi.fn(), create: vi.fn(async () => ({ id: "i" })) },
    payrollRun: { create: m.runCreate, update: vi.fn(), findUnique: vi.fn(async () => ({ id: "r" })) },
  };
  return {
    prisma: {
      payrollPeriod: { findUnique: vi.fn(async () => m.period), create: vi.fn() },
      payrollRun: { findUnique: m.runFindUnique, findMany: m.runFindMany },
      employee: { findMany: m.empFindMany },
      dailyAttendanceRecord: { findMany: empty },
      loanInstallment: { findMany: empty },
      employeeAdvance: { findMany: empty },
      employeeBonus: { findMany: empty },
      employeePenalty: { findMany: empty },
      $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx),
    },
  };
});

import { calculatePayrollRun, parseOffCycleScope } from "@/lib/services/hr/payroll-service";

describe("off-cycle payroll run", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.runFindUnique.mockResolvedValue(null);
    m.empFindMany.mockResolvedValue([]);
    m.runCreate.mockResolvedValue({ id: "r1" });
  });

  it("parses scopes", () => {
    expect(parseOffCycleScope(undefined)).toBeNull();
    expect(parseOffCycleScope("EMP:e1")).toEqual({ type: "EMP", id: "e1" });
    expect(parseOffCycleScope({ type: "DEPT", id: "d1" })).toEqual({ type: "DEPT", id: "d1" });
    expect(() => parseOffCycleScope("ALL:x")).toThrow();
  });

  it("skips employees already in the monthly run and filters one department", async () => {
    m.runFindMany.mockResolvedValue([{ Items: [{ employeeId: "e9" }] }]);
    await calculatePayrollRun({ companyId: "c1", month: 5, year: 2026, scope: "DEPT:d1" });
    const where = m.empFindMany.mock.calls[0][0].where;
    expect(where.departmentId).toBe("d1");
    expect(where.id).toEqual({ notIn: ["e9"] });
    expect(m.runFindMany.mock.calls[0][0].where.scopeKey).toBe("MONTHLY");
    expect(m.runCreate.mock.calls[0][0].data.scopeKey).toBe("DEPT:d1");
    expect(m.runFindUnique.mock.calls[0][0].where.companyId_periodId_scopeKey.scopeKey).toBe("DEPT:d1");
  });

  it("monthly run skips employees paid off-cycle and keeps MONTHLY key", async () => {
    m.runFindMany.mockResolvedValue([{ Items: [{ employeeId: "e1" }] }]);
    await calculatePayrollRun({ companyId: "c1", month: 5, year: 2026 });
    expect(m.empFindMany.mock.calls[0][0].where.id).toEqual({ notIn: ["e1"] });
    expect(m.runFindMany.mock.calls[0][0].where.scopeKey).toEqual({ not: "MONTHLY" });
    expect(m.runCreate.mock.calls[0][0].data.scopeKey).toBe("MONTHLY");
  });
});

describe("off-cycle preview", () => {
  it("splits included and excluded employees", async () => {
    const { previewOffCycleRun } = await import("@/lib/services/hr/payroll-service");
    m.runFindMany.mockResolvedValue([{ status: "APPROVED", Items: [{ employeeId: "e2" }] }]);
    m.empFindMany.mockResolvedValue([{ id: "e1" }, { id: "e2" }]);
    const r = await previewOffCycleRun({ companyId: "c1", month: 5, year: 2026, scope: "DEPT:d1" });
    expect(r.included.map((e) => e.id)).toEqual(["e1"]);
    expect(r.excluded.map((e) => e.id)).toEqual(["e2"]);
  });
});
