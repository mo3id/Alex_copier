// Payment-method normalization.
//
// The business exposes only Cash (كاش) and Credit (أجل), and the database enum
// now holds exactly those two values: the legacy INSTALLMENT/MIXED values were
// removed from the schema, the rows and the code.

export type NormalizedPaymentMethod = "CASH" | "CREDIT";

/** True when a value means the customer is billed on credit (أجل). */
export function isCreditLike(method: string | null | undefined): boolean {
  return method !== "CASH" && method !== null && method !== undefined;
}

/** Normalize any stored method to the two business-facing ones. */
export function normalizePaymentMethod(method: string | null | undefined): NormalizedPaymentMethod {
  return method === "CASH" ? "CASH" : "CREDIT";
}

/**
 * Validate an incoming method from the UI: only CASH and CREDIT are accepted;
 * legacy values are tolerated (coerced to CREDIT for backward compatibility).
 * Returns null for anything invalid.
 */
export function sanitizePaymentMethod(method: unknown): NormalizedPaymentMethod | null {
  if (typeof method !== "string" || !method) return null;
  if (method === "CASH" || method === "CREDIT") return method as NormalizedPaymentMethod;
  return null;
}
