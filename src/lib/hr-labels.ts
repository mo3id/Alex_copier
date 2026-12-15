import type { EmploymentStatus, LeaveStatus } from "@/generated/prisma/enums";

// Badges and exports share these labels. A new enum member must add a label.
const EMPLOYEE_STATUS_LABELS: Record<EmploymentStatus, string> = {
  ACTIVE: "hr.employees.badgeActive",
  ON_LEAVE: "hr.employees.badgeOnLeave",
  SUSPENDED: "hr.employees.badgeSuspended",
  TERMINATED: "hr.employees.badgeTerminated",
  RESIGNED: "hr.employees.badgeResigned",
};

const LEAVE_STATUS_LABELS: Record<LeaveStatus, string> = {
  PENDING: "hr.leaves.badgePending",
  APPROVED: "hr.leaves.badgeApproved",
  REJECTED: "hr.leaves.badgeRejected",
  CANCELLED: "hr.leaves.badgeCancelled",
};

function statusLabel<T extends string>(t: (key: string) => string, labels: Record<T, string>, status: string): string {
  return t(Object.prototype.hasOwnProperty.call(labels, status) ? labels[status as T] : "common.unknownStatus");
}

export function employeeStatusLabel(t: (key: string) => string, status: string): string {
  return statusLabel(t, EMPLOYEE_STATUS_LABELS, status);
}

export function leaveStatusLabel(t: (key: string) => string, status: string): string {
  return statusLabel(t, LEAVE_STATUS_LABELS, status);
}
