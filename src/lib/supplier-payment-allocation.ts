// Supplier payment allocation.
//
// A payment "on account" (no purchase order picked) used to sit beside the
// supplier's open orders without touching any of them: the supplier balance
// dropped, every purchase order kept its old remaining, and the two screens
// disagreed about the same 200 pounds.
//
// The policy the owner picked: a payment on account pays the OLDEST open
// purchase order first. This module is the one place that decides it, so the
// payment route, the purchase list and any later backfill cannot drift apart.
//
// A SupplierPayment points at a single purchase order (`purchaseOrderId` is
// unique), so one payment can settle one order. When the payment is larger than
// that order's remaining, the order is settled in full and the rest stays as an
// unallocated supplier credit — it is not spread over the next order, because
// the record has nowhere to put a second link.

export interface OpenOrderRow {
  id: string;
  total: number;
  paidAmount: number;
}

export interface AllocationResult {
  purchaseOrderId: string;
  allocated: number;
  /** Money the payment left over after settling that order. */
  unallocated: number;
}

/** Open orders, oldest first, still short of their total. */
export function pickOldestOpenOrder(orders: OpenOrderRow[]): OpenOrderRow | null {
  for (const order of orders) {
    if (Number(order.paidAmount) < Number(order.total)) return order;
  }
  return null;
}

/** How much of `amount` settles `order`. */
export function allocationFor(order: OpenOrderRow, amount: number): number {
  const remaining = Math.max(0, Number(order.total) - Number(order.paidAmount));
  return Math.min(Math.max(0, amount), remaining);
}

export function paymentStatusAfter(order: OpenOrderRow, allocated: number): "PAID" | "PARTIAL" {
  const paid = Number(order.paidAmount) + allocated;
  return paid >= Number(order.total) ? "PAID" : "PARTIAL";
}
