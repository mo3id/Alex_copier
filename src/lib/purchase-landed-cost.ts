/**
 * What a received purchase invoice actually puts into inventory, per item.
 *
 * The ledger posts one inventory figure for the invoice: the net after the
 * invoice discount, plus the shipping the company paid. The item's own cost has
 * to be that same figure divided by what arrived — otherwise the shelf is
 * valued at a price the books never posted, and the inventory account can never
 * equal quantity × cost for any item (ت4).
 *
 * The rule: every line carries its share of the invoice discount and of the
 * shipping, and the shares are proportional to the line's value. The parts add
 * up to exactly the figure posted to 1200, so nothing is left over.
 */

export interface LandedCostLine {
  productId: string;
  quantity: number;
  /** The order line's price, before the invoice discount. */
  unitPrice: number;
}

export interface LandedCostInput {
  /** The invoice-level discount, already a total amount. */
  discountAmount?: number | null;
  /** Transport on the whole invoice, added to the cost of the goods. */
  shippingCost?: number | null;
}

export interface LandedCost {
  /** The value this receipt posts into inventory for the item. */
  value: number;
  quantity: number;
  /** value ÷ quantity, the cost the shelf carries for what just arrived. */
  unitCost: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Per product, the value a receipt adds to inventory and the unit cost that
 * value implies. Two lines of the same product are summed before the division,
 * because one product has one cost on the shelf.
 */
export function landedCostByProduct(lines: LandedCostLine[], input: LandedCostInput = {}): Map<string, LandedCost> {
  // A caller without items (an order edited down to nothing, or a client that
  // does not load them) has nothing to allocate; it must not fail the save.
  if (!Array.isArray(lines)) return new Map();
  const grouped = new Map<string, { quantity: number; gross: number }>();
  for (const line of lines) {
    const quantity = Number(line.quantity) || 0;
    if (quantity <= 0) continue;
    const gross = quantity * (Number(line.unitPrice) || 0);
    const previous = grouped.get(line.productId);
    grouped.set(line.productId, {
      quantity: (previous?.quantity ?? 0) + quantity,
      gross: (previous?.gross ?? 0) + gross,
    });
  }

  const grossTotal = [...grouped.values()].reduce((sum, row) => sum + row.gross, 0);
  if (grossTotal <= 0) return new Map();

  // The discount and the shipping are spread over the lines by value. A
  // negative shipping or a discount larger than the invoice is a data error the
  // caller has already refused; here they are clamped so a line can never carry
  // a negative cost.
  const discount = Math.max(0, Math.min(Number(input.discountAmount) || 0, grossTotal));
  const shipping = Math.max(0, Number(input.shippingCost) || 0);
  const netTotal = grossTotal - discount;

  const result = new Map<string, LandedCost>();
  for (const [productId, row] of grouped) {
    const netShare = netTotal > 0 ? (row.gross / grossTotal) * netTotal : 0;
    const shippingShare = netTotal > 0 ? (netShare / netTotal) * shipping : 0;
    const value = round2(netShare + shippingShare);
    result.set(productId, {
      value,
      quantity: row.quantity,
      unitCost: round2(value / row.quantity),
    });
  }
  return result;
}

/**
 * The cost an item carries after a receipt: the value already on the shelf plus
 * the value that just arrived, over the quantity that is now there. This is the
 * only way the inventory account and quantity × cost stay equal after two
 * purchases at two different prices.
 */
export function weightedAverageCost(input: {
  priorQuantity: number;
  priorUnitCost: number;
  receivedQuantity: number;
  receivedValue: number;
}): number {
  const receivedQuantity = Number(input.receivedQuantity) || 0;
  const receivedValue = Number(input.receivedValue) || 0;
  // A shelf that was sold below zero carries no value to average with: the
  // goods that just arrived are all there is.
  const priorQuantity = Math.max(0, Number(input.priorQuantity) || 0);
  const totalQuantity = priorQuantity + receivedQuantity;
  if (totalQuantity <= 0) return 0;
  const priorValue = priorQuantity * (Number(input.priorUnitCost) || 0);
  return round2((priorValue + receivedValue) / totalQuantity);
}
