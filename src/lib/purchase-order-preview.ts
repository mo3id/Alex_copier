/**
 * The running totals above the purchase form.
 *
 * A line only counts once it names a product. The count already worked that way,
 * but the money did not: a row with a price typed and no product added its
 * amount to the invoice total, so the screen read «عدد الأصناف: 0» next to
 * «الإجمالي: 10,000» — a total for goods nobody selected.
 */
export type PurchasePreviewRow = { productId: string; quantity: string; unitPrice: string };

export function purchaseOrderTotals(rows: PurchasePreviewRow[]): { itemsCount: number; grandTotal: number } {
  let itemsCount = 0;
  let grandTotal = 0;
  for (const row of rows) {
    const quantity = parseInt(row.quantity, 10);
    const price = parseFloat(row.unitPrice);
    const named = row.productId !== "";
    const priced = Number.isFinite(quantity) && Number.isFinite(price) && quantity > 0 && price >= 0;
    if (!named || !priced) continue;
    const lineTotal = quantity * price;
    if (lineTotal <= 0) continue;
    itemsCount += 1;
    grandTotal += lineTotal;
  }
  return { itemsCount, grandTotal };
}
