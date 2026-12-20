import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  period: { id: "p1" },
  runFindUnique: vi.fn(),
  runFindMany: vi.fn(),
  empFindMany: vi.fn(),
  runCreate: vi.fn(),
  runUpdate: vi.fn(),
  itemCreate: vi.fn(),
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
    payrollItem: { deleteMany: vi.fn(), create: m.itemCreate },
    payrollRun: { create: m.runCreate, update: m.runUpdate, findUnique: vi.fn(async () => ({ id: "r1" })) },
    auditLog: { create: vi.fn(async () => ({ id: "audit-1" })) },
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
    m.runFindMany.mockResolvedValue([]);
    m.empFindMany.mockResolvedValue([]);
    m.runCreate.mockResolvedValue({ id: "r1" });
    m.itemCreate.mockResolvedValue({ id: "i1" });
  });

  it("parses scopes", () => {
    expect(parseOffCycleScope(undefined)).toBeNull();
    expect(parseOffCycleScope("EMP:e1")).toEqual({ type: "EMP", id: "e1" });
    expect(parseOffCycleScope({ type: "DEPT", id: "d1" })).toEqual({ type: "DEPT", id: "d1" });
    expect(() => parseOffCycleScope("ALL:x")).toThrow();
  });

  it("filters one employee (EMP:<id>) and computes run totals", async () => {
    m.runFindMany.mockResolvedValue([{ Items: [{ employeeId: "e9" }] }]);
    m.empFindMany.mockResolvedValue([
      {
        id: "e1",
        baseSalary: 6000,
        socialInsuranceEligible: false,
        socialInsuranceSalary: 0,
        socialInsuranceEmpPct: 0,
        socialInsuranceCompPct: 0,
        SalaryComponents: [],
      },
    ]);

    await calculatePayrollRun({ companyId: "c1", month: 5, year: 2026, scope: "EMP:e1" });

    const where = m.empFindMany.mock.calls[0][0].where;
    // An employee named explicitly is not filtered out by the "already paid"
    // rule; that combination is what produced an empty run.
    expect(where.id).toBe("e1");
    expect(m.runCreate.mock.calls[0][0].data).toMatchObject({
      scopeKey: "EMP:e1",
      totalGross: 6000,
      totalNet: 6000,
    });
  });

  it("skips employees already in the monthly run and filters one department", async () => {
    m.runFindMany.mockResolvedValue([{ Items: [{ employeeId: "e9" }] }]);
    m.empFindMany.mockResolvedValue([
      {
        id: "e1",
        baseSalary: 6000,
        socialInsuranceEligible: false,
        socialInsuranceSalary: 0,
        socialInsuranceEmpPct: 0,
        socialInsuranceCompPct: 0,
        SalaryComponents: [],
      },
    ]);
    await calculatePayrollRun({ companyId: "c1", month: 5, year: 2026, scope: "DEPT:d1" });
    const where = m.empFindMany.mock.calls[0][0].where;
    expect(where.departmentId).toBe("d1");
    expect(where.id).toEqual({ notIn: ["e9"] });
    expect(m.runFindMany.mock.calls[0][0].where.scopeKey).toBe("MONTHLY");
    expect(m.runCreate.mock.calls[0][0].data.scopeKey).toBe("DEPT:d1");
    expect(m.runFindUnique.mock.calls[0][0].where.companyId_periodId_scopeKey.scopeKey).toBe("DEPT:d1");
  });

  it("prevents duplicate locked runs for the same scope", async () => {
    m.runFindUnique.mockResolvedValue({ id: "r-locked", status: "LOCKED", scopeKey: "EMP:e1" });
    await expect(
      calculatePayrollRun({ companyId: "c1", month: 5, year: 2026, scope: "EMP:e1" }),
    ).rejects.toThrow("مقفل ومصروف بالفعل");
    expect(m.runCreate).not.toHaveBeenCalled();
  });

  it("recalculates an existing DRAFT off-cycle run in place without creating a duplicate", async () => {
    m.runFindUnique.mockResolvedValue({ id: "r-draft", status: "DRAFT", scopeKey: "DEPT:d1" });
    m.empFindMany.mockResolvedValue([
      {
        id: "e1",
        baseSalary: 6000,
        socialInsuranceEligible: false,
        socialInsuranceSalary: 0,
        socialInsuranceEmpPct: 0,
        socialInsuranceCompPct: 0,
        SalaryComponents: [],
      },
    ]);
    await calculatePayrollRun({ companyId: "c1", month: 5, year: 2026, scope: "DEPT:d1" });
    expect(m.runCreate).not.toHaveBeenCalled();
    expect(m.runUpdate).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "r-draft" },
    }));
  });

  it("monthly run skips employees paid off-cycle and keeps MONTHLY key", async () => {
    m.runFindMany.mockResolvedValue([{ Items: [{ employeeId: "e1" }] }]);
    m.empFindMany.mockResolvedValue([
      {
        id: "e1",
        baseSalary: 6000,
        socialInsuranceEligible: false,
        socialInsuranceSalary: 0,
        socialInsuranceEmpPct: 0,
        socialInsuranceCompPct: 0,
        SalaryComponents: [],
      },
    ]);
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
