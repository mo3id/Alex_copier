/** Net after trade-in, less payments and approved returns, rounded to piastres. */
export function salesInvoiceRemaining(net: number, paid: number, approvedReturnTotal: number = 0): number {
  return Math.max(0, Math.round((net - paid - approvedReturnTotal) * 100) / 100);
}
