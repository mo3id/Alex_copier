import { describe, expect, it } from "vitest";
import { payrollCalcGuardKey } from "@/lib/hr/payroll-calc-guard";

/**
 * كل سبب للوقوف ليه رسالة.
 *
 * The button did nothing: no request, no message. These are the reasons the
 * handler may stop before it sends, and every one of them has words.
 */
describe("the reasons a payroll calculation may not start", () => {
  it("says nothing when the form is complete", () => {
    expect(payrollCalcGuardKey({ companyCount: 3, companyId: "c1", scopeType: "MONTHLY", scopeId: "" })).toBeNull();
    expect(payrollCalcGuardKey({ companyCount: 1, companyId: "", scopeType: "MONTHLY", scopeId: "" })).toBeNull();
    expect(payrollCalcGuardKey({ companyCount: 3, companyId: "c1", scopeType: "DEPT", scopeId: "d1" })).toBeNull();
    expect(payrollCalcGuardKey({ companyCount: 3, companyId: "c1", scopeType: "EMP", scopeId: "e1" })).toBeNull();
  });

  it("asks for the company when the reader can pick and has not", () => {
    expect(payrollCalcGuardKey({ companyCount: 3, companyId: "", scopeType: "MONTHLY", scopeId: "" })).toBe("ui.chooseTheCompanyWhosePayroll");
  });

  it("asks for the department or the employee the run is scoped to", () => {
    expect(payrollCalcGuardKey({ companyCount: 1, companyId: "", scopeType: "DEPT", scopeId: "" })).toBe("ui.chooseTheDepartment");
    expect(payrollCalcGuardKey({ companyCount: 1, companyId: "", scopeType: "EMP", scopeId: "" })).toBe("ui.chooseTheEmployee");
  });

  it("never returns an empty key: a stop with no message would read as a dead button", () => {
    const cases = [
      { companyCount: 2, companyId: "", scopeType: "MONTHLY", scopeId: "" },
      { companyCount: 1, companyId: "", scopeType: "DEPT", scopeId: "" },
      { companyCount: 1, companyId: "", scopeType: "EMP", scopeId: "" },
    ];
    for (const input of cases) {
      const key = payrollCalcGuardKey(input);
      expect(typeof key).toBe("string");
      expect(key?.length ?? 0).toBeGreaterThan(3);
    }
  });
});
