/**
 * What a treasury KPI card shows.
 *
 * The screen has three states and they must not look alike: the numbers are
 * still coming (a skeleton), the load failed (an em dash, "we do not know"),
 * and a real zero. Rendering a hard 0 while the figures are unknown is what
 * made the treasury look empty on a slow or failed load, so the failure case
 * is decided here once and every card uses it.
 */
export type TreasuryKpiState = "loading" | "unknown" | "value";

export function treasuryKpiState(loading: boolean, loadError: string): TreasuryKpiState {
  if (loading) return "loading";
  if (loadError) return "unknown";
  return "value";
}

/** The text of a card; null means "draw the skeleton instead". */
export function treasuryKpiText(
  loading: boolean,
  loadError: string,
  value: number,
  format: (value: number) => string,
): string | null {
  const state = treasuryKpiState(loading, loadError);
  if (state === "loading") return null;
  if (state === "unknown") return "—";
  return format(value);
}
