import { describe, expect, it } from "vitest";
import {
  canLockPayrollRun,
  isPayrollMonthUnfinished,
  latestPeriodEmployeeCount,
  payrollStatusLabel,
  sumCalculatedPayrollNet,
  sumDisbursedPayrollNet,
} from "@/lib/payroll-status";

describe("payroll status labels", () => {
  it("uses distinct labels for calculated, approved, and locked runs", () => {
    expect(payrollStatusLabel("CALCULATED")).not.toBe(payrollStatusLabel("APPROVED"));
    expect(payrollStatusLabel("APPROVED")).not.toBe(payrollStatusLabel("LOCKED"));
  });

  it("allows locking only calculated or approved runs", () => {
    expect(canLockPayrollRun("DRAFT")).toBe(false);
    expect(canLockPayrollRun("CALCULATED")).toBe(true);
    expect(canLockPayrollRun("APPROVED")).toBe(false);
    expect(canLockPayrollRun("LOCKED")).toBe(false);
  });

  it("sums paid payroll net only for runs with a disbursement date", () => {
    expect(sumDisbursedPayrollNet([
      { totalNet: 100, disbursedAt: new Date("2026-08-01") },
      { totalNet: 200, disbursedAt: null },
      { totalNet: 300, disbursedAt: new Date("2026-09-01") },
    ])).toBe(400);
  });
});

describe("payroll dashboard figures (T27, T28, T30)", () => {
  it("counts employees of the latest month only", () => {
    expect(
      latestPeriodEmployeeCount([
        { employeeCount: 40, Period: { month: 11, year: 2026 } },
        { employeeCount: 31, Period: { month: 10, year: 2026 } },
        { employeeCount: 32, Period: { month: 9, year: 2026 } },
      ]),
    ).toBe(40);
    expect(latestPeriodEmployeeCount([])).toBe(0);
  });

  it("sums the calculated net of all runs", () => {
    expect(sumCalculatedPayrollNet([{ totalNet: 100 }, { totalNet: 50.5 }])).toBe(150.5);
  });

  it("flags the current and future months as unfinished", () => {
    const now = { month: 12, year: 2026 };
    expect(isPayrollMonthUnfinished(12, 2026, now)).toBe(true);
    expect(isPayrollMonthUnfinished(1, 2027, now)).toBe(true);
    expect(isPayrollMonthUnfinished(11, 2026, now)).toBe(false);
  });
});
