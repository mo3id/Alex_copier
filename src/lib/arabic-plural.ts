/**
 * Arabic counts for item lines. "1 أصناف" is what a template with a raw number
 * gives you; Arabic wants صنف واحد / صنفين / 3 أصناف / 11 صنفًا.
 */
export function itemsCountLabel(count: number): string {
  const n = Math.max(0, Math.trunc(Number(count) || 0));
  if (n === 0) return "0 صنف";
  if (n === 1) return "صنف واحد";
  if (n === 2) return "صنفين";
  if (n <= 10) return `${n} أصناف`;
  return `${n} صنفًا`;
}

/**
 * What the customer still owes once his trade-in is counted. A trade-in worth
 * more than the sale leaves a negative number: money the shop owes him, which
 * must not be flattened to zero.
 */
export function netAfterTradeIn(total: number, tradeInValue: number): number {
  const t = Number(total) || 0;
  const v = Number(tradeInValue) || 0;
  return Math.round((t - v) * 100) / 100;
}
