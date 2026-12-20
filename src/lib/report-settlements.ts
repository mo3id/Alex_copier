/**
 * Which settlements belong in the company report's activity list.
 *
 * Only a VERIFIED settlement has moved money. An INITIAL one is still waiting
 * (and a cancelled one never moved), yet the activity list used to print every
 * settlement as a cash row, so the list showed 2,000 that never entered a
 * treasury and the list footer disagreed with the flow cards above it.
 */
export type ReportSettlementStatus = "VERIFIED" | "INITIAL" | "CANCELLED" | string;

export function settlementsForActivityLedger<T extends { status?: ReportSettlementStatus | null }>(
  settlements: readonly T[] | null | undefined
): T[] {
  return (settlements ?? []).filter((s) => s.status === "VERIFIED");
}
