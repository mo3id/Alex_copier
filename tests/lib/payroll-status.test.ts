import { describe, expect, it } from "vitest";
import { payrollStatusLabel } from "@/lib/payroll-status";

describe("payroll status labels", () => {
  it("uses distinct labels for calculated, approved, and locked runs", () => {
    expect(payrollStatusLabel("CALCULATED")).not.toBe(payrollStatusLabel("APPROVED"));
    expect(payrollStatusLabel("APPROVED")).not.toBe(payrollStatusLabel("LOCKED"));
  });
});
