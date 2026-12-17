/**
 * The Arabic label for a service request status, in one place.
 *
 * The service requests screen has always shown «تم الحل»; the machine's
 * lifecycle panel printed the stored value instead, so the same request read
 * `RESOLVED` there. Sharing the map keeps the two screens from drifting.
 */
export const SERVICE_REQUEST_STATUS_LABELS: Record<string, string> = {
  NEW: "جديد",
  ASSIGNED: "تم التعيين",
  VISITED: "تمت الزيارة",
  RESOLVED: "تم الحل",
  NOT_RESOLVED: "لم يتم الحل",
  REASSIGNED: "إعادة التعيين",
  CLOSED: "مغلق",
};

/** The Arabic label for a status, or the stored value when it is unknown. */
export function serviceRequestStatusLabel(status: string | null | undefined): string {
  if (!status) return "";
  return SERVICE_REQUEST_STATUS_LABELS[status] ?? status;
}
