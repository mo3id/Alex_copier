/**
 * The HR pages store statuses as English enums (ACTIVE, PENDING, ...) and show
 * them translated on screen. Exports used to write the raw enum, so an Arabic
 * workbook carried "ACTIVE" next to Arabic column headers. The screens and the
 * exports now read the same map, so the two cannot drift apart.
 */

/** Employee work status -> i18n key under `hr.employees`. */
const EMPLOYEE_STATUS_LABELS: Record<string, string> = {
  ACTIVE: "hr.employees.badgeActive",
  ON_LEAVE: "hr.employees.badgeOnLeave",
  SUSPENDED: "hr.employees.badgeSuspended",
  TERMINATED: "hr.employees.badgeTerminated",
};

/** Leave request status -> i18n key under `hr.leaves`. */
const LEAVE_STATUS_LABELS: Record<string, string> = {
  PENDING: "hr.leaves.badgePending",
  APPROVED: "hr.leaves.badgeApproved",
  REJECTED: "hr.leaves.badgeRejected",
};

export function employeeStatusLabel(t: (key: string) => string, status: string): string {
  return t(EMPLOYEE_STATUS_LABELS[status] ?? "hr.employees.badgeTerminated");
}

export function leaveStatusLabel(t: (key: string) => string, status: string): string {
  const key = LEAVE_STATUS_LABELS[status];
  return key ? t(key) : status;
}
