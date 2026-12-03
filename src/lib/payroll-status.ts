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
