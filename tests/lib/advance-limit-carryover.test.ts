import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => {
  const aggregate = vi.fn();
  const db = {
    employeeAdvanceSchedule: {
      aggregate,
      findMany: vi.fn().mockResolvedValue([]),
    },
    employee: {
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn(),
    },
    attendanceRecord: { findMany: vi.fn().mockResolvedValue([]) },
    dailyAttendanceRecord: { findMany: vi.fn().mockResolvedValue([]) },
    loanInstallment: { findMany: vi.fn().mockResolvedValue([]) },
    employeeAdvance: { findMany: vi.fn().mockResolvedValue([]) },
    employeeBonus: { findMany: vi.fn().mockResolvedValue([]) },
    employeePenalty: { findMany: vi.fn().mockResolvedValue([]) },
    payrollPeriod: { findUnique: vi.fn(), findFirst: vi.fn(), create: vi.fn() },
    payrollRun: { findUnique: vi.fn(), findUniqueOrThrow: vi.fn(), findMany: vi.fn().mockResolvedValue([]), create: vi.fn(), update: vi.fn() },
    payrollItem: { create: vi.fn().mockResolvedValue({ id: "pi-1" }), deleteMany: vi.fn() },
    payrollItemComponent: { createMany: vi.fn().mockResolvedValue({ count: 0 }), deleteMany: vi.fn() },
    hrSetting: { findUnique: vi.fn().mockResolvedValue({ companyId: "c1", maxAdvancePercentOfSalary: 50, taxEnabled: false, taxPersonalExemption: 0, standardWorkingDays: 30, dailyWorkingHours: 8, overtimeWeekdayRate: 1.5, absenceDeductionMultiplier: 1, lateGraceMinutes: 15, lateDeductionEnabled: false }) },
    taxBracket: { findMany: vi.fn().mockResolvedValue([]) },
    auditLog: { create: vi.fn().mockResolvedValue({ id: "audit-1" }) },
    $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(db)),
  };
  return { aggregate, db };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
vi.mock("@/lib/treasury", () => ({
  postTreasuryTransaction: vi.fn(),
  reverseTreasuryTransaction: vi.fn(),
}));
vi.mock("@/lib/services/hr/payroll-accounting", () => ({
  validatePayrollAccountMapping: vi.fn(),
  getPayrollAccounts: vi.fn(),
}));

import { buildAdvanceSchedulePlan } from "@/lib/services/hr/loan-advance-service";
import { calculatePayrollRun } from "@/lib/services/hr/payroll-service";

describe("Task 1: Monthly advance limit with carry-over", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.aggregate.mockResolvedValue({ _sum: { amount: 0 } });
  });

  it("returns empty schedules when amount is 0", async () => {
    const plan = await buildAdvanceSchedulePlan({
      companyId: "c1",
      employeeId: "e1",
      salary: 10000,
      amount: 0,
      startMonth: 5,
      startYear: 2026,
    });
    expect(plan).toEqual({ schedules: [], excessAmount: 0, carryOverMonths: 0 });
  });

  it("keeps advance in current month when below salary", async () => {
    const plan = await buildAdvanceSchedulePlan({
      companyId: "c1",
      employeeId: "e1",
      salary: 10000,
      amount: 4000,
      startMonth: 5,
      startYear: 2026,
    });
    expect(plan.schedules).toEqual([{ month: 5, year: 2026, amount: 4000 }]);
    expect(plan.excessAmount).toBe(0);
    expect(plan.carryOverMonths).toBe(0);
  });

  it("keeps advance in current month when equal to salary", async () => {
    const plan = await buildAdvanceSchedulePlan({
      companyId: "c1",
      employeeId: "e1",
      salary: 10000,
      amount: 10000,
      startMonth: 5,
      startYear: 2026,
    });
    expect(plan.schedules).toEqual([{ month: 5, year: 2026, amount: 10000 }]);
    expect(plan.excessAmount).toBe(0);
    expect(plan.carryOverMonths).toBe(0);
  });

  it("carries excess over to next month when above salary", async () => {
    const plan = await buildAdvanceSchedulePlan({
      companyId: "c1",
      employeeId: "e1",
      salary: 10000,
      amount: 14000,
      startMonth: 5,
      startYear: 2026,
    });
    expect(plan.schedules).toEqual([
      { month: 5, year: 2026, amount: 10000 },
      { month: 6, year: 2026, amount: 4000 },
    ]);
    expect(plan.excessAmount).toBe(4000);
    expect(plan.carryOverMonths).toBe(1);
  });

  it("carries excess across two+ months including year rollover", async () => {
    const plan = await buildAdvanceSchedulePlan({
      companyId: "c1",
      employeeId: "e1",
      salary: 10000,
      amount: 25000,
      startMonth: 12,
      startYear: 2026,
    });
    expect(plan.schedules).toEqual([
      { month: 12, year: 2026, amount: 10000 },
      { month: 1, year: 2027, amount: 10000 },
      { month: 2, year: 2027, amount: 5000 },
    ]);
    expect(plan.excessAmount).toBe(15000);
    expect(plan.carryOverMonths).toBe(2);
  });

  it("respects existing advances in the same month (several advances in one month)", async () => {
    mocks.aggregate
      .mockResolvedValueOnce({ _sum: { amount: 6000 } })
      .mockResolvedValueOnce({ _sum: { amount: 0 } });

    const plan = await buildAdvanceSchedulePlan({
      companyId: "c1",
      employeeId: "e1",
      salary: 10000,
      amount: 7000,
      startMonth: 5,
      startYear: 2026,
    });
    expect(plan.schedules).toEqual([
      { month: 5, year: 2026, amount: 4000 },
      { month: 6, year: 2026, amount: 3000 },
    ]);
    expect(plan.excessAmount).toBe(3000);
    expect(mocks.aggregate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          companyId: "c1",
          employeeId: "e1",
          status: { in: ["PENDING", "DEDUCTED"] },
        }),
      }),
    );
  });

  it("scopes schedule queries by companyId (two companies)", async () => {
    await buildAdvanceSchedulePlan({
      companyId: "company-B",
      employeeId: "e2",
      salary: 8000,
      amount: 5000,
      startMonth: 7,
      startYear: 2026,
    });
    expect(mocks.aggregate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ companyId: "company-B", employeeId: "e2" }),
      }),
    );
  });

  it("caps advance deduction in payroll so net is never negative and does not duplicate advance component", async () => {
    mocks.db.payrollPeriod.findUnique.mockResolvedValue({
      id: "per-1",
      companyId: "c1",
      month: 5,
      year: 2026,
      startDate: new Date("2026-05-01"),
      endDate: new Date("2026-05-31"),
    });
    mocks.db.employee.findMany.mockResolvedValue([
      {
        id: "e1",
        companyId: "c1",
        baseSalary: 10000,
        status: "ACTIVE",
        SalaryComponents: [],
      },
    ]);
    mocks.db.loanInstallment.findMany.mockResolvedValue([
      { id: "inst-1", amount: 3000, Loan: { employeeId: "e1" } },
    ]);
    mocks.db.employeeAdvanceSchedule.findMany.mockResolvedValue([
      { id: "sch-1", advanceId: "adv-1", employeeId: "e1", amount: 9000, month: 5, year: 2026, status: "PENDING", Advance: { id: "adv-1", createdAt: new Date() } },
    ]);
    mocks.db.payrollRun.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: "run-1", Items: [] });
    mocks.db.payrollRun.findUniqueOrThrow.mockResolvedValue({ id: "run-1", Items: [] });
    mocks.db.payrollRun.create.mockResolvedValue({ id: "run-1" });

    const run = await calculatePayrollRun({ companyId: "c1", month: 5, year: 2026 });
    const itemCall = mocks.db.payrollItem.create.mock.calls[0][0];
    const item = itemCall.data;
    expect(item.loansAmount).toBe(3000);
    expect(item.advancesAmount).toBe(7000);
    expect(item.netSalary).toBe(0);
    const compCall = mocks.db.payrollItemComponent.createMany.mock.calls[0][0];
    const advComponents = compCall.data.filter((c: { label: string }) => c.label.includes("Advance"));
    expect(advComponents).toHaveLength(1);
    expect(advComponents[0].amount).toBe(7000);
    expect(run?.id).toBe("run-1");
  });
});
