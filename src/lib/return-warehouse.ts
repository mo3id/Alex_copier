/**
 * Which store a returned unit goes back to.
 *
 * A sale leaves from the store its line names. The return used to put every
 * unit back into the company's main warehouse: a sale of 2 from «مخزن مصطفى
 * رضوان» came back as a unit in the main store, so the store it left from
 * stayed short and the main one grew a line it never had. The invoice line is
 * the source, per line and per unit — and one invoice can ship the same product
 * from two stores, so a returned quantity is split across them.
 */

export interface ReturnSourceLine {
  /** The invoice line the units came from. */
  itemId: string;
  /** The store that line shipped from; null on a line written before lines carried one. */
  warehouseId: string | null;
  /** How many units of this product are still returnable on that line. */
  remaining: number;
}

export interface ReturnAllocation {
  itemId: string;
  warehouseId: string | null;
  quantity: number;
}

/**
 * Split one returned quantity across the invoice lines it came from, taking the
 * line with the most left first. A quantity larger than every line together is
 * allocated up to what the lines allow; the caller's own check refuses the rest.
 */
export function allocateReturnAcrossLines(lines: ReturnSourceLine[], quantity: number): ReturnAllocation[] {
  const ordered = [...lines].sort((a, b) => b.remaining - a.remaining);
  const allocations: ReturnAllocation[] = [];
  let left = quantity;
  for (const line of ordered) {
    if (left <= 0) break;
    const take = Math.min(line.remaining, left);
    if (take <= 0) continue;
    allocations.push({ itemId: line.itemId, warehouseId: line.warehouseId, quantity: take });
    left -= take;
  }
  return allocations;
}

/**
 * The returnable lines of one product, per invoice line, after what was already
 * returned against that line.
 */
export function returnSourceLines(
  items: { id: string; productId: string; quantity: number; warehouseId?: string | null }[],
  productId: string,
  alreadyReturnedByItem: Map<string, number>,
): ReturnSourceLine[] {
  return items
    .filter((item) => item.productId === productId)
    .map((item) => ({
      itemId: item.id,
      warehouseId: item.warehouseId ?? null,
      remaining: Math.max(0, item.quantity - (alreadyReturnedByItem.get(item.id) ?? 0)),
    }))
    .filter((line) => line.remaining > 0);
}
