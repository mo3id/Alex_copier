export function displayOrderReference(id: string, prefix: "SO" | "PO"): string {
  return `${prefix}-${id.slice(-8).toUpperCase()}`;
}

/**
 * A sales invoice carries a sequential number (SO-2026-000001) the accountant
 * can quote in the tax return. Rows created before numbering existed keep the
 * reference derived from their id, so history stays readable.
 */
export function salesOrderReference(order: { id: string; invoiceNumber?: string | null }): string {
  return order.invoiceNumber?.trim() || displayOrderReference(order.id, "SO");
}
