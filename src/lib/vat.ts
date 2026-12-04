/**
 * VAT helpers for the "tax invoice" checkbox.
 * New tax invoices default to the global VAT setting (default 14%) unless
 * a per-invoice rate is explicitly entered.
 */
export const DEFAULT_VAT_RATE = 14;

/** Normalizes a configured global VAT percentage (0..100, rounded to 2 decimals). */
export function normalizeVatRate(raw: unknown, fallback = DEFAULT_VAT_RATE): number {
  const rate = typeof raw === "string" && raw.trim() === "" ? NaN : Number(raw);
  if (!Number.isFinite(rate) || rate < 0 || rate > 100) return fallback;
  return Math.round(rate * 100) / 100;
}

/**
 * Resolves the effective VAT rate for a sales invoice.
 * - Non-tax invoices only use a rate if one was explicitly entered (> 0).
 * - Tax invoices use the entered rate when positive, otherwise `defaultRate`.
 */
export function resolveTaxRate(
  isTaxInvoice: unknown,
  rawRate: unknown,
  defaultRate = DEFAULT_VAT_RATE,
): number {
  const rate = Number(rawRate);
  if (isTaxInvoice) {
    if (Number.isFinite(rate) && rate > 0) return Math.min(Math.round(rate * 100) / 100, 100);
    return normalizeVatRate(defaultRate, DEFAULT_VAT_RATE);
  }
  return Number.isFinite(rate) && rate > 0 ? Math.min(Math.round(rate * 100) / 100, 100) : 0;
}
