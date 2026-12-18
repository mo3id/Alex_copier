/**
 * What a returned unit is worth.
 *
 * A sale invoice can carry a line discount and an order-level discount, and the
 * tax is computed on what is left after both. Valuing a return at the raw unit
 * price therefore credits the customer more than they were charged, leaves the
 * tax unreversed, and shifts the difference onto the customer's balance. The
 * returned quantity is worth its share of the net invoice plus its share of the
 * tax, and nothing else.
 */

export interface ReturnValueLine {
  id: string;
  quantity: number;
  unitPrice: number;
  discount?: number | null;
}

export interface ReturnValueOrder {
  discount?: number | null;
  discountType?: string | null;
  taxRate?: number | null;
  items: ReturnValueLine[];
}

export interface ReturnValue {
  /** Value of one returned unit, so the stored unit price matches the total. */
  unitPrice: number;
  /** Net of the invoice discounts plus the reversed tax for the returned quantity. */
  total: number;
  net: number;
  tax: number;
}

const round2 = (value: number) => Math.round(value * 100) / 100;

/** Line value after its own discount, before any order-level discount or tax. */
export function lineNetValue(line: ReturnValueLine): number {
  const gross = line.quantity * line.unitPrice;
  return Math.max(0, gross - Math.min(line.discount ?? 0, gross));
}

/**
 * Value `returnQty` units of one line at their share of the invoice.
 *
 * The order discount is spread across the lines by their net weight, and the
 * tax follows the same weight, so returning part of one line never changes what
 * the other lines are worth.
 */
export function returnValueForLine(
  order: ReturnValueOrder,
  lineId: string,
  returnQty: number,
): ReturnValue | null {
  const line = order.items.find((item) => item.id === lineId);
  if (!line || !(returnQty > 0)) return null;

  const nets = order.items.map((item) => ({ id: item.id, net: lineNetValue(item) }));
  const subtotal = nets.reduce((sum, item) => sum + item.net, 0);
  const lineNet = nets.find((item) => item.id === lineId)?.net ?? 0;

  // A line with no value, or an order with no lines, falls back to the raw
  // price so a return is never blocked by a zero-weight division.
  if (!(subtotal > 0) || !(line.quantity > 0)) {
    const total = round2(returnQty * line.unitPrice);
    return { unitPrice: round2(total / returnQty), total, net: total, tax: 0 };
  }

  const discountValue = Math.max(0, order.discount ?? 0);
  const orderDiscount =
    order.discountType === "PERCENTAGE"
      ? (subtotal * Math.min(discountValue, 100)) / 100
      : Math.min(discountValue, subtotal);
  const taxable = subtotal - orderDiscount;
  const tax = (taxable * Math.max(0, order.taxRate ?? 0)) / 100;

  const share = lineNet / subtotal;
  const ratio = Math.min(returnQty, line.quantity) / line.quantity;
  const net = (lineNet - orderDiscount * share) * ratio;
  const taxShare = tax * share * ratio;
  const total = round2(net + taxShare);

  return { unitPrice: round2(total / returnQty), total, net: round2(net), tax: round2(taxShare) };
}
