/**
 * VAT for the "tax invoice" checkbox. There is no global tax setting yet, so the
 * rate is per invoice: the user-entered rate when it is a positive number,
 * otherwise the default below. A global setting is proposed in the PR (it needs
 * a column migration, so it was left for the owner's decision).
 */
export const DEFAULT_VAT_RATE = 14;

export function resolveTaxRate(isTaxInvoice: unknown, rawRate: unknown): number {
  const rate = Number(rawRate);
  if (isTaxInvoice) {
    return Number.isFinite(rate) && rate > 0 ? Math.min(rate, 100) : DEFAULT_VAT_RATE;
  }
  return Number.isFinite(rate) && rate > 0 ? Math.min(rate, 100) : 0;
}
