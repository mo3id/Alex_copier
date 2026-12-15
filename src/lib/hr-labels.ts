/**
 * The HR pages store statuses as English enums (ACTIVE, PENDING, ...) and show
 * them translated on screen. Exports used to write the raw enum, so an Arabic
 * workbook carried "ACTIVE" next to Arabic column headers. The screens and the
 * exports now read the same map, so the two cannot drift apart.
 */

/** Employee work status -> i18n key under `hr.employees`. */
export const EMPLOYEE_STATUS_LABELS: Record<string, string> = {
  ACTIVE: "hr.employees.statusActive",
  ON_LEAVE: "hr.employees.statusOnLeave",
  SUSPENDED: "hr.employees.statusSuspended",
  TERMINATED: "hr.employees.statusTerminated",
};

/** Leave request status -> i18n key under `hr.leaves`. */
export const LEAVE_STATUS_LABELS: Record<string, string> = {
  PENDING: "hr.leaves.statPending",
  APPROVED: "hr.leaves.statApproved",
  REJECTED: "hr.leaves.statRejected",
};
