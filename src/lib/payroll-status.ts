/**
 * Shared Arabic status label for PayrollRun across screen table, details modal, and print sheet.
 */
export function payrollStatusLabel(status: string): string {
  const map: Record<string, string> = {
    DRAFT: "مسودة",
    CALCULATED: "محسوب وجاهز للقفل",
    APPROVED: "محسوب وجاهز للقفل",
    LOCKED: "مقفل (Locked)",
  };
  return map[status] || status || "-";
}
