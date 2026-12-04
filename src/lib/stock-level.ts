export const DEFAULT_MIN_STOCK = 5;

export type StockLevel = "negative" | "out" | "low" | "ok";

export function effectiveMinStock(minStock: number | null | undefined): number {
  return typeof minStock === "number" && Number.isFinite(minStock) && minStock >= 0 ? minStock : DEFAULT_MIN_STOCK;
}

/**
 * negative: below zero (sold beyond stock); out: exactly zero;
 * low: above zero and at or below the item's minimum (default 5); ok otherwise.
 */
export function stockLevel(quantity: number, minStock?: number | null): StockLevel {
  if (quantity < 0) return "negative";
  if (quantity === 0) return "out";
  return quantity <= effectiveMinStock(minStock) ? "low" : "ok";
}

/** undefined = field not sent, null = clear it, number = new minimum, "invalid" = reject. */
export function parseMinStock(value: unknown, sent: boolean): number | null | undefined | "invalid" {
  if (!sent) return undefined;
  if (value === null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : "invalid";
}
