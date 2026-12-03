import { describe, expect, it } from "vitest";
import { canLockPayrollRun, payrollStatusLabel, sumDisbursedPayrollNet } from "@/lib/payroll-status";

describe("payroll status labels", () => {
  it("uses distinct labels for calculated, approved, and locked runs", () => {
    expect(payrollStatusLabel("CALCULATED")).not.toBe(payrollStatusLabel("APPROVED"));
    expect(payrollStatusLabel("APPROVED")).not.toBe(payrollStatusLabel("LOCKED"));
  });

  it("allows locking only calculated or approved runs", () => {
    expect(canLockPayrollRun("DRAFT")).toBe(false);
    expect(canLockPayrollRun("CALCULATED")).toBe(true);
    expect(canLockPayrollRun("APPROVED")).toBe(true);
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
