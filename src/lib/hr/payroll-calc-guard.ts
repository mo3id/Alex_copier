/**
 * شروط بدء احتساب كشف الرواتب.
 *
 * The calculation button did nothing at all: no request, no message. Every
 * reason to stop is now a named message key, so a stop can never be silent —
 * and the list of reasons is testable instead of living inside the click
 * handler.
 */
export type PayrollCalcGuardInput = {
  /** How many companies the reader may run payroll for. */
  companyCount: number;
  companyId: string;
  /** MONTHLY, DEPT or EMP. */
  scopeType: string;
  scopeId: string;
};

/** The message key to show, or null when the calculation may start. */
export function payrollCalcGuardKey(input: PayrollCalcGuardInput): string | null {
  // A blank company used to fall back to the actor's own company on the server,
  // so a run could land on a real company while the screen said "all companies".
  if (input.companyCount > 1 && !input.companyId) return "ui.chooseTheCompanyWhosePayroll";
  if (input.scopeType !== "MONTHLY" && !input.scopeId) {
    return input.scopeType === "DEPT" ? "ui.chooseTheDepartment" : "ui.chooseTheEmployee";
  }
  return null;
}
