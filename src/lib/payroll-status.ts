/**
 * Payroll status label, in the language the user is reading.
 *
 * The status is shown on the payroll screens and printed on the sheet, so it
 * comes from the dictionary like every other label instead of a second copy of
 * the Arabic text here.
 */
export function payrollStatusLabel(t: (key: string) => string, status: string): string {
  const map: Record<string, string> = {
    DRAFT: "payrollStatus.draft",
    CALCULATED: "payrollStatus.calculated",
    APPROVED: "payrollStatus.approved",
    LOCKED: "payrollStatus.locked",
  };
  return map[status] ? t(map[status]) : status || "-";
}

/** The lock service only accepts a calculated run, so only that state shows the button. */
/**
 * Locking needs a decision first: a run is calculated (DRAFT), then approved,
 * then locked. The button used to appear only for a status of CALCULATED, which
 * nothing ever wrote — a calculated run is saved as DRAFT so an unreviewed
 * payroll never reaches the books — so no run was ever lockable. APPROVED is
 * the state that unlocks, and CALCULATED stays accepted for older rows.
 */
export function canLockPayrollRun(status: string): boolean {
  return status === "APPROVED" || status === "CALCULATED";
}

/** A calculated run waiting for the approval decision. */
export function canApprovePayrollRun(status: string): boolean {
  return status === "DRAFT" || status === "CALCULATED";
}

/** Sum of the net of every calculated run, paid or not (الصافي المحتسب). */
export function sumCalculatedPayrollNet(runs: { totalNet: number }[]): number {
  return runs.reduce((sum, run) => sum + (Number(run.totalNet) || 0), 0);
}

/**
 * Employees covered by the most recent payroll month. Summing every run of
 * every month counted the same active employee once per month.
 */
export function latestPeriodEmployeeCount(
  runs: { employeeCount?: number | null; Period?: { month: number; year: number } | null }[],
): number {
  let best = -1;
  for (const r of runs) {
    if (r.Period) best = Math.max(best, r.Period.year * 12 + r.Period.month);
  }
  if (best < 0) return 0;
  return runs.reduce(
    (sum, r) => (r.Period && r.Period.year * 12 + r.Period.month === best ? sum + (r.employeeCount || 0) : sum),
    0,
  );
}

/** True when the month has not ended yet, so attendance and deductions are still incomplete. */
export function isPayrollMonthUnfinished(month: number, year: number, current: { month: number; year: number }): boolean {
  return year * 12 + month >= current.year * 12 + current.month;
}

export function sumDisbursedPayrollNet(runs: { totalNet: number; disbursedAt?: unknown }[]): number {
  return runs.reduce(
    (sum, run) => (run.disbursedAt ? sum + (Number(run.totalNet) || 0) : sum),
    0,
  );
}

/**
 * Approving a run posts its accrual, so a run can be in the journal while its
 * status column still says APPROVED. The screen showed that run as «معتمد» with
 * «قفل وترحيل» still on it, and the payout step never opened: the run was
 * posted in fact and stuck in appearance. The sheet's state is read from the
 * entry it actually has.
 */
export function effectivePayrollStatus(run: { status: string; journalEntryId?: string | null }): string {
  if (run.status === "LOCKED") return "LOCKED";
  if (run.journalEntryId && (run.status === "APPROVED" || run.status === "CALCULATED" || run.status === "DRAFT")) {
    return "LOCKED";
  }
  return run.status;
}

/** True when the accrual is in the journal, whatever the status column says. */
export function isPayrollRunPosted(run: { status: string; journalEntryId?: string | null }): boolean {
  return effectivePayrollStatus(run) === "LOCKED";
}
