/** Shared Arabic status label for payroll screens and printed sheets. */
export function payrollStatusLabel(status: string): string {
  const map: Record<string, string> = {
    DRAFT: "مسودة",
    CALCULATED: "محسوب وجاهز للقفل",
    APPROVED: "معتمد",
    LOCKED: "مقفل",
  };
  return map[status] || status || "-";
}

export function canLockPayrollRun(status: string): boolean {
  return status === "CALCULATED" || status === "APPROVED";
}

export function sumDisbursedPayrollNet(runs: { totalNet: number; disbursedAt?: unknown }[]): number {
  return runs.reduce(
    (sum, run) => (run.disbursedAt ? sum + (Number(run.totalNet) || 0) : sum),
    0,
  );
}
