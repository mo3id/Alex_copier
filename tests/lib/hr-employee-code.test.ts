import { describe, expect, it } from "vitest";
import { employeeCodeSuffix, isValidEmployeeCode, nextEmployeeCode, normalizeDigits } from "@/lib/hr-employee-code";

describe("employee codes", () => {
  it("normalises Arabic-Indic digits to ASCII", () => {
    expect(normalizeDigits("٤٠")).toBe("40");
    expect(normalizeDigits("EMP-٠٤٢")).toBe("EMP-042");
  });

  it("only accepts the EMP-NNN shape", () => {
    expect(isValidEmployeeCode("EMP-042")).toBe(true);
    expect(isValidEmployeeCode("emp-7")).toBe(false);
    expect(isValidEmployeeCode("٤٠")).toBe(false);
    expect(isValidEmployeeCode("EMP-٠٤٢")).toBe(true);
    expect(isValidEmployeeCode(null)).toBe(false);
  });

  it("reads the suffix of legacy shapes too", () => {
    expect(employeeCodeSuffix("EMP-DEPT-004")).toBe(4);
    expect(employeeCodeSuffix("٤٠")).toBe(40);
    expect(employeeCodeSuffix("بدون رقم")).toBeNull();
  });

  it("never hands out a code that already exists, including an Arabic-Indic one", () => {
    expect(nextEmployeeCode(["EMP-042", "٤٠", "EMP-DEPT-004"])).toBe("EMP-043");
  });
});
